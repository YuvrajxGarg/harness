/**
 * Writes each test's result to a small file VZN follows, so the app can show an agent's tests
 * live even when the agent runs them in the background. It only adds a reporter: the tests, their
 * output and their exit code stay as they were. It writes nothing unless the shell belongs to a
 * VZN thread (`T3CODE_THREAD_ID`), and never in CI.
 */
// A Vitest reporter runs plain callbacks in Vitest's own process, outside any Effect.
// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalTimers:off
// @effect-diagnostics globalRandom:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  TEST_EVENTS_MAX_FILE_BYTES,
  TEST_EVENTS_ROTATE_BYTES,
  TEST_EVENTS_VERSION,
  defaultTestEventsDirectory,
  isTestThreadId,
  testEventsFileName,
  testHash,
} from "@t3tools/shared/testEvents";

const FLUSH_MS = 200;
const FLUSH_BYTES = 64 * 1024;
const NAME_MAX = 200;

// The parts of Vitest's reporter API used here, so this file needs no Vitest types.
interface ReportedModule {
  readonly moduleId: string;
  readonly children: { allTests(): Iterable<unknown> };
}
interface ReportedCase {
  readonly fullName: string;
  readonly module: ReportedModule;
  result(): { readonly state: string };
  diagnostic(): { readonly duration?: number } | undefined;
}

export interface VznTestReporterOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
}

/** The events file of the shell's thread, or null outside a VZN thread and in CI. */
function eventsFileName(env: NodeJS.ProcessEnv): string | null {
  const threadId = env.T3CODE_THREAD_ID?.trim() ?? "";
  if (env.CI || !isTestThreadId(threadId)) return null;
  return testEventsFileName(NodeCrypto.createHash("sha256").update(threadId).digest("hex"));
}

/**
 * Opens the events file for appending, never through a link: the folder is shared, and a link
 * there must not make a test run write into, or empty, the file it points to.
 */
function openEventsFile(path: string): number | null {
  const noFollow = NodeFS.constants.O_NOFOLLOW;
  // Windows has no O_NOFOLLOW; a link is refused before opening instead.
  if (noFollow === undefined && NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
    return null;
  const fd = NodeFS.openSync(
    path,
    NodeFS.constants.O_WRONLY |
      NodeFS.constants.O_APPEND |
      NodeFS.constants.O_CREAT |
      (noFollow ?? 0),
    0o600,
  );
  if (NodeFS.fstatSync(fd).isFile()) return fd;
  NodeFS.closeSync(fd);
  return null;
}

/** Writes through the opened handle only, so what is emptied or added to is the file checked. */
function withEventsFile(path: string, use: (fd: number) => void) {
  const fd = openEventsFile(path);
  if (fd === null) return;
  try {
    use(fd);
  } finally {
    NodeFS.closeSync(fd);
  }
}

export class VznTestReporter {
  private readonly path: string | null;
  private readonly threadId: string;
  private readonly now: () => number;
  private root = process.cwd();
  private run = "";
  private buffer = "";
  private written = 0;
  private capped = false;
  private failed = false;
  /** The folder is a link: nothing is written this run. */
  private blocked = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly files = new Map<string, number>();

  constructor(options: VznTestReporterOptions = {}) {
    const env = options.env ?? process.env;
    this.now = options.now ?? Date.now;
    const name = eventsFileName(env);
    this.threadId = env.T3CODE_THREAD_ID?.trim() ?? "";
    this.path =
      name === null ? null : NodePath.join(defaultTestEventsDirectory(env, NodeOS.homedir()), name);
  }

  onInit(vitest: { readonly config: { readonly root: string } }) {
    this.root = vitest.config.root;
  }

  onTestRunStart() {
    if (this.path === null) return;
    this.run = `${this.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.files.clear();
    this.capped = false;
    this.failed = false;
    this.written = 0;
    this.blocked = false;
    this.guard(() => {
      const directory = NodePath.dirname(this.path!);
      NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (NodeFS.lstatSync(directory).isSymbolicLink()) {
        this.blocked = true;
        return;
      }
      withEventsFile(this.path!, (fd) => {
        const size = NodeFS.fstatSync(fd).size;
        // Earlier runs are kept only while they are small; VZN shows the last two.
        if (size > TEST_EVENTS_ROTATE_BYTES) NodeFS.ftruncateSync(fd, 0);
        this.written = size > TEST_EVENTS_ROTATE_BYTES ? 0 : size;
      });
    });
    // The thread id lets VZN list the file; its name is only the id's hash.
    this.emit({
      v: TEST_EVENTS_VERSION,
      k: "start",
      r: this.run,
      at: this.now(),
      th: this.threadId,
    });
  }

  onTestModuleCollected(module: ReportedModule) {
    if (this.path === null || this.run === "") return;
    let count = 0;
    for (const _test of module.children.allTests()) count++;
    this.emit({
      k: "file",
      r: this.run,
      i: this.fileIndex(module),
      f: this.relative(module),
      n: count,
    });
  }

  onTestCaseResult(test: ReportedCase) {
    if (this.path === null || this.run === "") return;
    const state = test.result().state;
    const mark = state === "passed" ? "p" : state === "failed" ? "f" : "s";
    if (mark === "f") this.failed = true;
    const duration = test.diagnostic()?.duration;
    this.emit({
      k: "test",
      r: this.run,
      i: this.fileIndex(test.module),
      s: mark,
      h: testHash(test.fullName),
      ...(duration === undefined ? {} : { d: Math.max(0, Math.round(duration)) }),
      ...(mark === "f" ? { t: test.fullName.slice(0, NAME_MAX) } : {}),
      at: this.now(),
    });
  }

  onTestRunEnd(
    _modules: ReadonlyArray<unknown>,
    errors: ReadonlyArray<unknown>,
    reason: "passed" | "failed" | "interrupted",
  ) {
    if (this.path === null || this.run === "") return;
    const outcome =
      reason === "interrupted"
        ? "interrupted"
        : this.failed || errors.length > 0
          ? "failed"
          : reason;
    this.capped = false;
    this.emit({ k: "end", r: this.run, at: this.now(), s: outcome }, true);
    this.flush();
    this.run = "";
  }

  private fileIndex(module: ReportedModule): number {
    let index = this.files.get(module.moduleId);
    if (index === undefined) {
      index = this.files.size;
      this.files.set(module.moduleId, index);
    }
    return index;
  }

  private relative(module: ReportedModule): string {
    const relative = NodePath.relative(this.root, module.moduleId.split("?")[0]!);
    // Outside the root, only the file's own name is written.
    return relative.startsWith("..") || NodePath.isAbsolute(relative)
      ? NodePath.basename(module.moduleId)
      : relative.split(NodePath.sep).join("/");
  }

  private emit(event: object, always = false) {
    if (this.capped || this.blocked) return;
    const line = `${JSON.stringify(event)}\n`;
    if (!always && this.written + this.buffer.length + line.length > TEST_EVENTS_MAX_FILE_BYTES) {
      this.capped = true;
      this.buffer += `${JSON.stringify({ k: "cap", r: this.run })}\n`;
      this.flush();
      return;
    }
    this.buffer += line;
    if (this.buffer.length >= FLUSH_BYTES) this.flush();
    else if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), FLUSH_MS);
      this.timer.unref?.();
    }
  }

  private flush() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.buffer === "" || this.path === null) return;
    const chunk = this.buffer;
    this.buffer = "";
    this.guard(() =>
      withEventsFile(this.path!, (fd) => {
        NodeFS.writeSync(fd, chunk);
        this.written += Buffer.byteLength(chunk);
      }),
    );
  }

  /** A full disk or a missing folder must never fail the tests. */
  private guard(write: () => void) {
    try {
      write();
    } catch {
      // Live results are a convenience; the run goes on without them.
    }
  }
}

/** The reporters for a test config: Vitest's own default, then this one inside a VZN thread. */
export function vznTestReporters<T>(
  defaults: ReadonlyArray<T>,
  env: NodeJS.ProcessEnv = process.env,
): Array<T | VznTestReporter> {
  if (eventsFileName(env) === null) {
    return [...defaults];
  }
  return [...defaults, new VznTestReporter({ env })];
}
