import { ProjectId, ThreadId, type ActionsTestRun } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mergeTests } from "./actions.ts";

const run = (id: string): ActionsTestRun => ({
  id,
  status: "running",
  startedAt: 1,
  endedAt: null,
  passed: 1,
  failed: 0,
  skipped: 0,
  total: 2,
  capped: false,
  files: [{ name: "a.test.ts", total: 2, results: "p", durationMs: 1 }],
  failures: [],
  perSecond: [1],
});
const thread = (id: string, version: number, runs: ReadonlyArray<ActionsTestRun> | null) => ({
  threadId: ThreadId.make(id),
  projectId: ProjectId.make("p"),
  title: id,
  version,
  runs,
});

describe("mergeTests", () => {
  it("fills in the runs of a thread the server left out as unchanged", () => {
    const held = new Map();
    mergeTests(held, { at: 1, threads: [thread("a", 1, [run("r1")])] });
    const merged = mergeTests(held, { at: 2, threads: [thread("a", 1, null)] });
    expect(merged.threads[0]?.runs?.[0]?.id).toBe("r1");
  });

  it("drops a thread it never had runs for", () => {
    expect(mergeTests(new Map(), { at: 1, threads: [thread("a", 1, null)] }).threads).toEqual([]);
  });
});
