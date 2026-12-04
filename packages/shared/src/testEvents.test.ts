import { describe, expect, it } from "vite-plus/test";

import {
  TEST_EVENTS_MAX_LINE_BYTES,
  TEST_RUN_STALE_MS,
  TestEventLineReader,
  applyTestEvent,
  cleanTestFileName,
  emptyTestRunsState,
  parseTestEvent,
  snapshotTestRun,
  isTestEventsFileName,
  testEventsFileName,
  testHash,
  threadIdOfStartLine,
  type TestEvent,
} from "./testEvents.ts";

const fold = (events: ReadonlyArray<TestEvent>, now = 10_000) => {
  const state = emptyTestRunsState();
  for (const event of events) applyTestEvent(state, event, now);
  return state;
};

describe("parseTestEvent", () => {
  it("reads each kind of event", () => {
    expect(parseTestEvent('{"v":1,"k":"start","r":"run1","at":1000}')).toEqual({
      k: "start",
      r: "run1",
      at: 1000,
    });
    expect(
      parseTestEvent('{"k":"test","r":"run1","i":0,"s":"f","h":"abc","d":12,"t":"x"}'),
    ).toEqual({
      k: "test",
      r: "run1",
      i: 0,
      s: "f",
      h: "abc",
      d: 12,
      t: "x",
    });
  });

  it.each([
    ["not JSON", "{"],
    ["an array", "[1]"],
    ["a run id with a path", '{"k":"start","r":"../x","at":1}'],
    ["a file index past the limit", '{"k":"file","r":"a","i":5000,"f":"x","n":1}'],
    ["a negative count", '{"k":"file","r":"a","i":0,"f":"x","n":-1}'],
    ["an unknown state", '{"k":"test","r":"a","i":0,"s":"x","h":"a"}'],
    ["an unknown kind", '{"k":"rm","r":"a"}'],
    [
      "a line over the limit",
      `{"k":"cap","r":"a","pad":"${"x".repeat(TEST_EVENTS_MAX_LINE_BYTES)}"}`,
    ],
  ])("drops %s", (_name, line) => {
    expect(parseTestEvent(line)).toBe(null);
  });
});

describe("file names", () => {
  it("names a file after the thread id's hash, and nothing else", () => {
    const digest = "a".repeat(64);
    expect(testEventsFileName(digest)).toBe(`${"a".repeat(40)}.ndjson`);
    expect(testEventsFileName("../etc/passwd")).toBe(null);
    expect(testEventsFileName("")).toBe(null);
    expect(isTestEventsFileName(`${"0".repeat(40)}.ndjson`)).toBe(true);
    expect(isTestEventsFileName("thread-1.ndjson")).toBe(false);
    expect(isTestEventsFileName(`${"0".repeat(40)}.ndjson.tmp`)).toBe(false);
  });

  it("reads the thread id a file's first line claims", () => {
    const delegated = "thread:delegated-task:command%3Amcp%3Ax";
    expect(threadIdOfStartLine(JSON.stringify({ k: "start", r: "a", at: 1, th: delegated }))).toBe(
      delegated,
    );
    expect(threadIdOfStartLine(JSON.stringify({ k: "test", th: "x" }))).toBe(null);
    expect(threadIdOfStartLine(JSON.stringify({ k: "start", th: "a\u202eb" }))).toBe(null);
    expect(threadIdOfStartLine(JSON.stringify({ k: "start", th: "x".repeat(513) }))).toBe(null);
    expect(threadIdOfStartLine("{not json")).toBe(null);
  });

  it("never shows a folder outside the run's root", () => {
    expect(cleanTestFileName("apps/web/src/a.test.ts")).toBe("apps/web/src/a.test.ts");
    expect(cleanTestFileName("/Users/me/secret/a.test.ts")).toBe("a.test.ts");
    expect(cleanTestFileName("C:\\Users\\me\\a.test.ts")).toBe("a.test.ts");
    expect(cleanTestFileName("../../me/a.test.ts")).toBe("a.test.ts");
    expect(cleanTestFileName("~/a.test.ts")).toBe("a.test.ts");
    expect(cleanTestFileName("src/\u202ea\u0000.test.ts")).toBe("src/a.test.ts");
    expect(cleanTestFileName("")).toBe("unnamed");
  });
});

describe("applyTestEvent", () => {
  const start = (r: string, at = 1_000): TestEvent => ({ k: "start", r, at });
  const file = (r: string, i: number, f: string, n: number): TestEvent => ({
    k: "file",
    r,
    i,
    f,
    n,
  });
  const result = (
    r: string,
    i: number,
    s: "p" | "f" | "s",
    name: string,
    at = 2_000,
  ): TestEvent => ({
    k: "test",
    r,
    i,
    s,
    h: testHash(name),
    d: 5,
    t: name,
    at,
  });

  it("counts each file's tests as they finish", () => {
    const state = fold([
      start("a"),
      file("a", 0, "src/one.test.ts", 3),
      result("a", 0, "p", "one"),
      result("a", 0, "f", "two"),
    ]);
    const snapshot = snapshotTestRun(state.runs[0]!, 3_000);
    expect(snapshot).toMatchObject({
      status: "running",
      passed: 1,
      failed: 1,
      total: 3,
      files: [{ name: "src/one.test.ts", total: 3, results: "pf", durationMs: 10 }],
      failures: [{ file: "src/one.test.ts", name: "two" }],
      perSecond: [0, 2],
    });
  });

  it("shows no total until a file is counted", () => {
    const state = fold([start("a"), result("a", 0, "p", "one")]);
    expect(snapshotTestRun(state.runs[0]!, 3_000)).toMatchObject({ total: null, passed: 1 });
  });

  it("marks a test that failed in the run before and passes now", () => {
    const state = fold([
      start("a"),
      file("a", 0, "src/one.test.ts", 2),
      result("a", 0, "p", "one"),
      result("a", 0, "f", "two"),
      { k: "end", r: "a", at: 3_000, s: "failed" },
      start("b", 4_000),
      file("b", 0, "src/one.test.ts", 2),
      result("b", 0, "p", "one", 4_500),
      result("b", 0, "p", "two", 4_600),
      { k: "end", r: "b", at: 5_000, s: "passed" },
    ]);
    expect(state.runs.map((run) => snapshotTestRun(run, 6_000))).toMatchObject([
      { id: "a", status: "failed" },
      { id: "b", status: "passed", files: [{ results: "pr" }] },
    ]);
  });

  it("keeps two runs, and ends one that never ended when the next starts", () => {
    const state = fold([start("a"), start("b", 2_000), start("c", 3_000)]);
    expect(state.runs.map((run) => run.id)).toEqual(["b", "c"]);
    expect(snapshotTestRun(state.runs[0]!, 3_000).status).toBe("interrupted");
  });

  it("calls a run that went quiet interrupted", () => {
    const state = fold([start("a"), result("a", 0, "p", "one")]);
    expect(snapshotTestRun(state.runs[0]!, 2_000 + TEST_RUN_STALE_MS + 1)).toMatchObject({
      status: "interrupted",
      endedAt: 2_000,
    });
  });

  it("never calls a run with a failure passed", () => {
    const state = fold([
      start("a"),
      result("a", 0, "f", "x"),
      { k: "end", r: "a", at: 3_000, s: "passed" },
    ]);
    expect(snapshotTestRun(state.runs[0]!, 4_000).status).toBe("failed");
  });

  it("ignores events of unknown or finished runs", () => {
    const state = fold([
      result("ghost", 0, "p", "one"),
      start("a"),
      { k: "end", r: "a", at: 1_500, s: "passed" },
      result("a", 0, "f", "late"),
    ]);
    expect(snapshotTestRun(state.runs[0]!, 4_000)).toMatchObject({ failed: 0, status: "passed" });
  });

  it("bounds what a huge run keeps", () => {
    const events: Array<TestEvent> = [start("a")];
    for (let index = 0; index < 6_000; index++) events.push(result("a", 0, "f", `t${index}`));
    const run = snapshotTestRun(fold(events).runs[0]!, 4_000);
    expect(run.failed).toBe(6_000);
    expect(run.files[0]!.results).toHaveLength(5_000);
    expect(run.failures).toHaveLength(50);
  });
});

describe("TestEventLineReader", () => {
  it("waits for the rest of a cut line", () => {
    const reader = new TestEventLineReader();
    expect(reader.push('{"a":')).toEqual([]);
    expect(reader.push('1}\n{"b"')).toEqual(['{"a":1}']);
    expect(reader.push(":2}\n")).toEqual(['{"b":2}']);
  });

  it("drops a line over the limit whole, then reads on", () => {
    const reader = new TestEventLineReader();
    expect(reader.push("x".repeat(TEST_EVENTS_MAX_LINE_BYTES + 1))).toEqual([]);
    expect(reader.push("still the long line")).toEqual([]);
    expect(reader.push("\nok\n")).toEqual(["ok"]);
  });

  it("reads a large chunk of short lines in one pass", () => {
    const reader = new TestEventLineReader();
    expect(reader.push("a\n".repeat(100_000))).toHaveLength(100_000);
  });
});
