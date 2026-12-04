// Reads a byte range of an open file without following links, which needs Node's own handle.
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStringDecoder from "node:string_decoder";

import type { ActionsTestRun } from "@t3tools/contracts";
import {
  TEST_EVENTS_MAX_FILE_BYTES,
  TestEventLineReader,
  applyTestEvent,
  emptyTestRunsState,
  parseTestEvent,
  snapshotTestRun,
  testEventsFileName,
  threadIdOfTestEventsFile,
  type TestRunsState,
} from "@t3tools/shared/testEvents";

/** Read per ask and file, so a huge file is taken in over several asks and never all at once. */
const READ_CHUNK_BYTES = 512 * 1024;
const MAX_FOLLOWED = 50;
/** Files in the folder looked at when listing; the rest are older or someone else's. */
const MAX_LISTED_FILES = 200;
const RECENT_TESTS_MS = 24 * 60 * 60_000;

interface Followed {
  offset: number;
  identity: string;
  version: number;
  decoder: NodeStringDecoder.StringDecoder;
  reader: TestEventLineReader;
  state: TestRunsState;
}

const fresh = (identity: string): Followed => ({
  offset: 0,
  identity,
  version: 0,
  decoder: new NodeStringDecoder.StringDecoder("utf8"),
  reader: new TestEventLineReader(),
  state: emptyTestRunsState(),
});

/**
 * Follows the files the test reporter appends to. Each ask reads only what was added since the
 * last: one `stat` for an unchanged file, at most one chunk for a changed one.
 */
export class LiveTestFollowers {
  private readonly followed = new Map<string, Followed>();
  private nextVersion = 1;
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  /** Thread ids with a file changed within `RECENT_TESTS_MS`, newest first. */
  async recentThreadIds(now: number, limit: number): Promise<ReadonlyArray<string>> {
    let names: Array<string>;
    try {
      names = await NodeFSP.readdir(this.directory);
    } catch {
      return [];
    }
    const candidates = names.flatMap((name) => {
      const threadId = threadIdOfTestEventsFile(name);
      return threadId === null ? [] : [{ name, threadId }];
    });
    const stated = await Promise.all(
      candidates.slice(0, MAX_LISTED_FILES).map(async ({ name, threadId }) => {
        try {
          const info = await NodeFSP.lstat(NodePath.join(this.directory, name));
          return info.isFile() ? { threadId, mtimeMs: info.mtimeMs } : null;
        } catch {
          return null;
        }
      }),
    );
    return stated
      .flatMap((entry) => (entry === null || now - entry.mtimeMs > RECENT_TESTS_MS ? [] : [entry]))
      .toSorted((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(0, limit)
      .map((entry) => entry.threadId);
  }

  /** The thread's last runs, or null when it has no file. Reads what was appended since. */
  async read(
    threadId: string,
    now: number,
  ): Promise<{ readonly version: number; readonly runs: ReadonlyArray<ActionsTestRun> } | null> {
    const name = testEventsFileName(threadId);
    if (name === null) return null;
    const path = NodePath.join(this.directory, name);
    let handle: NodeFSP.FileHandle;
    try {
      // A link could point anywhere; only a plain file is read.
      handle = await NodeFSP.open(
        path,
        NodeFSP.constants.O_RDONLY | (NodeFSP.constants.O_NOFOLLOW ?? 0),
      );
    } catch {
      this.followed.delete(threadId);
      return null;
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) return null;
      const identity = `${info.dev}:${info.ino}`;
      let entry = this.followed.get(threadId);
      // A new file, or the reporter started this one again.
      if (entry === undefined || entry.identity !== identity || info.size < entry.offset) {
        entry = fresh(identity);
        entry.version = this.nextVersion++;
        this.followed.delete(threadId);
        this.followed.set(threadId, entry);
        this.trim();
      }
      const end = Math.min(info.size, TEST_EVENTS_MAX_FILE_BYTES);
      if (end > entry.offset) {
        const length = Math.min(end - entry.offset, READ_CHUNK_BYTES);
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, entry.offset);
        entry.offset += bytesRead;
        const lines = entry.reader.push(entry.decoder.write(buffer.subarray(0, bytesRead)));
        for (const line of lines) {
          const event = parseTestEvent(line);
          if (event !== null) applyTestEvent(entry.state, event, now);
        }
        entry.version = this.nextVersion++;
      }
      const runs = entry.state.runs.map((run) => snapshotTestRun(run, now));
      // A run that went quiet turns `interrupted` with no new byte, so the version must change.
      const settled = runs.map((run) => run.status).join();
      return { version: entry.version * 8 + statusCode(settled), runs };
    } finally {
      await handle.close();
    }
  }

  private trim() {
    for (const key of this.followed.keys()) {
      if (this.followed.size <= MAX_FOLLOWED) return;
      this.followed.delete(key);
    }
  }
}

/** A small number that changes when a run turns from running to interrupted. */
function statusCode(statuses: string): number {
  return statuses.split(",").filter((status) => status === "interrupted").length % 8;
}
