/**
 * Live test events: the reporter appends one JSON line per event to `<dir>/<hash>.ndjson`,
 * and the server follows the file. Any process of the account can write it, so it is parsed as
 * untrusted: bounded lines and counts, no paths outside the run's root, no text but test names.
 */
export const TEST_EVENTS_VERSION = 1;
/** The reporter stops writing a run's events past this. */
export const TEST_EVENTS_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** A file this large is started again when the next run begins. */
export const TEST_EVENTS_ROTATE_BYTES = 2 * 1024 * 1024;
export const TEST_EVENTS_MAX_LINE_BYTES = 4 * 1024;
const MAX_FILES_PER_RUN = 2_000;
const MAX_RESULTS_PER_FILE = 5_000;
const MAX_FAILURES = 50;
const MAX_NAME_LENGTH = 200;
const MAX_FILE_NAME_LENGTH = 300;
const MAX_RATE_BUCKETS = 600;
/** Runs kept per thread: the newest, and the one before it to compare. */
const RUNS_KEPT = 2;
/** A run with no event for this long lost its reporter. */
export const TEST_RUN_STALE_MS = 2 * 60_000;

/** Files are named after the thread id's SHA-256, so any id makes a safe name. */
const THREAD_FILE = /^([0-9a-f]{40})\.ndjson$/;
const MAX_THREAD_ID_LENGTH = 512;
const RUN_ID = /^[A-Za-z0-9_-]{1,40}$/;
const HASH = /^[0-9a-z]{1,13}$/;

/** Control and invisible characters, and the marks that make text read backwards. */
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Where the reporter writes and the server reads: the same for every VZN of the account. */
export function defaultTestEventsDirectory(env: NodeJS.ProcessEnv, home: string): string {
  const override = env.VZN_TEST_EVENTS_DIR?.trim();
  if (override) return override;
  return `${home.replace(/[\\/]+$/, "")}/.cache/vzn/test-events`;
}

/** Takes the hex SHA-256 of the thread id; Node hashes it, so this file needs no Node. */
export function testEventsFileName(threadIdSha256: string): string | null {
  const name = `${threadIdSha256.slice(0, 40)}.ndjson`;
  return THREAD_FILE.test(name) ? name : null;
}

export function isTestEventsFileName(fileName: string): boolean {
  return THREAD_FILE.test(fileName);
}

export function isTestThreadId(threadId: string): boolean {
  return (
    threadId.length > 0 &&
    threadId.length <= MAX_THREAD_ID_LENGTH &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(threadId)
  );
}

/** The thread id a file's first line claims. The reader checks it against the file's name. */
export function threadIdOfStartLine(line: string): string | null {
  if (line.length > TEST_EVENTS_MAX_LINE_BYTES) return null;
  try {
    const event: unknown = JSON.parse(line);
    if (typeof event !== "object" || event === null) return null;
    const { k, th } = event as { k?: unknown; th?: unknown };
    return k === "start" && typeof th === "string" && isTestThreadId(th) ? th : null;
  } catch {
    return null;
  }
}

/** A short stable id for a test, so two runs can be compared without keeping names. */
export function testHash(text: string): string {
  // FNV-1a, 32 bit.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const cleanText = (text: string, max: number) =>
  text
    .slice(0, max * 4)
    .replace(UNSAFE_CHARACTERS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/**
 * A test file's name as shown: relative, with `/` between folders. An absolute path or one that
 * leaves the root keeps only its last part, so no home or user folder is ever shown.
 */
export function cleanTestFileName(name: string): string {
  const slashed = cleanText(name, MAX_FILE_NAME_LENGTH * 2).replace(/\\/g, "/");
  const parts = slashed.split("/").filter((part) => part !== "" && part !== ".");
  const absolute = /^([A-Za-z]:)?\//.test(slashed) || /^[A-Za-z]:/.test(slashed);
  const shown = absolute || parts.includes("..") || parts.includes("~") ? parts.slice(-1) : parts;
  const joined = shown.join("/").slice(-MAX_FILE_NAME_LENGTH);
  return joined === "" ? "unnamed" : joined;
}

export type TestEvent =
  | { readonly k: "start"; readonly r: string; readonly at: number }
  | {
      readonly k: "file";
      readonly r: string;
      readonly i: number;
      readonly f: string;
      readonly n: number;
    }
  | {
      readonly k: "test";
      readonly r: string;
      readonly i: number;
      readonly s: "p" | "f" | "s";
      readonly h: string;
      readonly d?: number;
      readonly t?: string;
      readonly at?: number;
    }
  | {
      readonly k: "end";
      readonly r: string;
      readonly at: number;
      readonly s: "passed" | "failed" | "interrupted";
    }
  | { readonly k: "cap"; readonly r: string };

const isCount = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e14;

/** One line of the file, or null when it is not a well-formed event. */
export function parseTestEvent(line: string): TestEvent | null {
  if (line.length === 0 || line.length > TEST_EVENTS_MAX_LINE_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const event = raw as Record<string, unknown>;
  const run = event.r;
  if (typeof run !== "string" || !RUN_ID.test(run)) return null;
  switch (event.k) {
    case "start":
      return isTime(event.at) ? { k: "start", r: run, at: event.at } : null;
    case "file":
      if (!isCount(event.i, MAX_FILES_PER_RUN - 1) || typeof event.f !== "string") return null;
      if (!isCount(event.n, 1_000_000)) return null;
      return { k: "file", r: run, i: event.i, f: event.f, n: event.n };
    case "test": {
      if (!isCount(event.i, MAX_FILES_PER_RUN - 1)) return null;
      if (event.s !== "p" && event.s !== "f" && event.s !== "s") return null;
      if (typeof event.h !== "string" || !HASH.test(event.h)) return null;
      return {
        k: "test",
        r: run,
        i: event.i,
        s: event.s,
        h: event.h,
        ...(isCount(event.d, 24 * 60 * 60_000) ? { d: event.d } : {}),
        ...(typeof event.t === "string" ? { t: event.t } : {}),
        ...(isTime(event.at) ? { at: event.at } : {}),
      };
    }
    case "end":
      if (!isTime(event.at)) return null;
      if (event.s !== "passed" && event.s !== "failed" && event.s !== "interrupted") return null;
      return { k: "end", r: run, at: event.at, s: event.s };
    case "cap":
      return { k: "cap", r: run };
    default:
      return null;
  }
}

/** `p` passed, `f` failed, `s` skipped, `r` passed after failing in the run before. */
export type TestResultMark = "p" | "f" | "s" | "r";

interface FileState {
  name: string;
  total: number | null;
  results: string;
  durationMs: number;
}

export interface TestRunState {
  readonly id: string;
  readonly startedAt: number;
  endedAt: number | null;
  outcome: "passed" | "failed" | "interrupted" | null;
  lastEventAt: number;
  passed: number;
  failed: number;
  skipped: number;
  capped: boolean;
  readonly files: Array<FileState | undefined>;
  readonly failedHashes: Map<number, Set<string>>;
  readonly failures: Array<{ readonly file: string; readonly name: string }>;
  /** Tests finished in each second since the start. */
  readonly perSecond: Array<number>;
}

export interface TestRunsState {
  /** Oldest first, at most `RUNS_KEPT`. */
  readonly runs: Array<TestRunState>;
}

export const emptyTestRunsState = (): TestRunsState => ({ runs: [] });

function bump(perSecond: Array<number>, second: number) {
  if (second < 0 || second >= MAX_RATE_BUCKETS) return;
  while (perSecond.length <= second) perSecond.push(0);
  perSecond[second] = (perSecond[second] ?? 0) + 1;
}

/** Folds one event in. `now` stands in for the time of an event that carries none. */
export function applyTestEvent(state: TestRunsState, event: TestEvent, now: number): void {
  if (event.k === "start") {
    if (state.runs.some((run) => run.id === event.r)) return;
    state.runs.push({
      id: event.r,
      startedAt: event.at,
      endedAt: null,
      outcome: null,
      lastEventAt: event.at,
      passed: 0,
      failed: 0,
      skipped: 0,
      capped: false,
      files: [],
      failedHashes: new Map(),
      failures: [],
      perSecond: [],
    });
    // A run whose end never came was cut short.
    for (const earlier of state.runs.slice(0, -1)) {
      if (earlier.endedAt === null) {
        earlier.endedAt = earlier.lastEventAt;
        earlier.outcome = "interrupted";
      }
    }
    while (state.runs.length > RUNS_KEPT) state.runs.shift();
    return;
  }
  const run = state.runs.find((candidate) => candidate.id === event.r);
  if (run === undefined || run.endedAt !== null) return;
  run.lastEventAt = "at" in event && event.at !== undefined ? event.at : now;
  switch (event.k) {
    case "file": {
      const known = run.files[event.i];
      if (known !== undefined) {
        known.total = Math.max(known.total ?? 0, event.n, known.results.length);
        return;
      }
      run.files[event.i] = {
        name: cleanTestFileName(event.f),
        total: event.n,
        results: "",
        durationMs: 0,
      };
      return;
    }
    case "test": {
      let file = run.files[event.i];
      if (file === undefined) {
        file = { name: "unnamed", total: null, results: "", durationMs: 0 };
        run.files[event.i] = file;
      }
      const previous = state.runs.at(-2);
      const failedBefore =
        previous !== undefined && previous !== run
          ? previous.failedHashes.get(indexOfName(previous, file.name))
          : undefined;
      let mark: TestResultMark = event.s;
      if (event.s === "p") {
        run.passed++;
        if (failedBefore?.has(event.h) === true) mark = "r";
      } else if (event.s === "f") {
        run.failed++;
        let hashes = run.failedHashes.get(event.i);
        if (hashes === undefined) {
          hashes = new Set();
          run.failedHashes.set(event.i, hashes);
        }
        if (hashes.size < MAX_RESULTS_PER_FILE) hashes.add(event.h);
        if (run.failures.length < MAX_FAILURES) {
          run.failures.push({
            file: file.name,
            name: cleanText(event.t ?? "", MAX_NAME_LENGTH) || "unnamed test",
          });
        }
      } else {
        run.skipped++;
      }
      if (file.results.length < MAX_RESULTS_PER_FILE) file.results += mark;
      if (file.total !== null && file.results.length > file.total) file.total = file.results.length;
      if (event.d !== undefined) file.durationMs += event.d;
      bump(run.perSecond, Math.floor((run.lastEventAt - run.startedAt) / 1000));
      return;
    }
    case "end":
      run.endedAt = event.at;
      run.outcome = event.s === "passed" && run.failed > 0 ? "failed" : event.s;
      return;
    case "cap":
      run.capped = true;
      return;
  }
}

function indexOfName(run: TestRunState, name: string): number {
  return run.files.findIndex((file) => file?.name === name);
}

export type TestRunStatus = "running" | "passed" | "failed" | "interrupted";

export interface TestRunSnapshot {
  readonly id: string;
  readonly status: TestRunStatus;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  /** Tests counted so far; null until any file is counted. */
  readonly total: number | null;
  readonly capped: boolean;
  readonly files: ReadonlyArray<{
    readonly name: string;
    readonly total: number | null;
    readonly results: string;
    readonly durationMs: number;
  }>;
  readonly failures: ReadonlyArray<{ readonly file: string; readonly name: string }>;
  readonly perSecond: ReadonlyArray<number>;
}

export function snapshotTestRun(run: TestRunState, now: number): TestRunSnapshot {
  const stale = run.endedAt === null && now - run.lastEventAt > TEST_RUN_STALE_MS;
  const status: TestRunStatus = run.outcome ?? (stale ? "interrupted" : "running");
  const files = run.files.flatMap((file) => (file === undefined ? [] : [{ ...file }]));
  const counted = files.filter((file) => file.total !== null);
  return {
    id: run.id,
    status,
    startedAt: run.startedAt,
    endedAt: run.endedAt ?? (stale ? run.lastEventAt : null),
    passed: run.passed,
    failed: run.failed,
    skipped: run.skipped,
    total: counted.length === 0 ? null : counted.reduce((sum, file) => sum + (file.total ?? 0), 0),
    capped: run.capped,
    files,
    failures: [...run.failures],
    perSecond: [...run.perSecond],
  };
}

/**
 * Reads appended text a chunk at a time. A line cut at the chunk's end waits for the rest; a line
 * longer than the limit is dropped whole, so a huge or garbled file costs at most its size once.
 */
export class TestEventLineReader {
  private partial = "";
  private skipping = false;

  push(chunk: string): Array<string> {
    const lines: Array<string> = [];
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf("\n", start);
      if (newline === -1) break;
      const piece = chunk.slice(start, newline);
      if (this.skipping) {
        this.skipping = false;
      } else if (this.partial.length + piece.length <= TEST_EVENTS_MAX_LINE_BYTES) {
        lines.push(this.partial + piece);
      }
      this.partial = "";
      start = newline + 1;
    }
    const rest = chunk.slice(start);
    if (!this.skipping) {
      if (this.partial.length + rest.length > TEST_EVENTS_MAX_LINE_BYTES) {
        this.partial = "";
        this.skipping = true;
      } else {
        this.partial += rest;
      }
    }
    return lines;
  }
}
