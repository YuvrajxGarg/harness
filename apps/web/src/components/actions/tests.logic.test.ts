import type { ActionsTestRun } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  cardRun,
  ciTotals,
  dotsOf,
  editsBetween,
  folderOf,
  groupByFolder,
  isTestJob,
  testsHeadline,
  testsPollDelay,
  worstFile,
} from "./tests.logic";

const run = (over: Partial<ActionsTestRun> = {}): ActionsTestRun => ({
  id: "r",
  status: "passed",
  startedAt: 1_000,
  endedAt: 2_000,
  passed: 2,
  failed: 0,
  skipped: 0,
  total: 2,
  capped: false,
  files: [{ name: "src/a.test.ts", total: 2, results: "pp", durationMs: 4 }],
  failures: [],
  perSecond: [2],
  ...over,
});

describe("dotsOf", () => {
  it("shows finished tests, then the running one, then those waiting", () => {
    expect(dotsOf({ results: "pf", total: 5 }, true).dots).toEqual(["p", "f", "n", "w", "w"]);
    expect(dotsOf({ results: "pf", total: 3 }, false).dots).toEqual(["p", "f", "w"]);
  });

  it("folds a long row, and a failure always shows", () => {
    const results = `${"p".repeat(999)}f`;
    const { dots, perDot } = dotsOf({ results, total: 1_000 }, false, 100);
    expect(perDot).toBe(10);
    expect(dots).toHaveLength(100);
    expect(dots.at(-1)).toBe("f");
    expect(dots.filter((dot) => dot === "f")).toHaveLength(1);
  });

  it("counts a file with no total by what finished", () => {
    expect(dotsOf({ results: "ps", total: null }, true).dots).toEqual(["p", "s"]);
  });
});

describe("folders", () => {
  it("groups apps and packages by their own folder", () => {
    expect(folderOf("apps/web/src/a.test.ts")).toBe("apps/web");
    expect(folderOf("packages/shared/src/a.test.ts")).toBe("packages/shared");
    expect(folderOf("scripts/lib/a.test.ts")).toBe("scripts");
    expect(folderOf("a.test.ts")).toBe(".");
  });

  it("adds files up, failures first", () => {
    const folders = groupByFolder([
      { name: "apps/web/a.test.ts", total: 2, results: "pp", durationMs: 1 },
      { name: "apps/server/b.test.ts", total: 3, results: "pf", durationMs: 2 },
      { name: "apps/web/c.test.ts", total: null, results: "p", durationMs: 3 },
    ]);
    expect(
      folders.map((folder) => [folder.name, folder.files, folder.total, folder.failed]),
    ).toEqual([
      ["apps/server", 1, 3, 1],
      ["apps/web", 2, null, 0],
    ]);
  });
});

describe("edits and headlines", () => {
  const items = [
    { fileName: "src/a.ts", additions: 4, deletions: 1, at: 1_500 },
    { fileName: "src/a.ts", additions: 2, deletions: 1, at: 2_500 },
    { fileName: "src/b.ts", additions: 1, at: 3_500 },
  ];

  it("sums the edits made between two times", () => {
    expect(editsBetween(items, 2_000, 3_000)).toEqual({
      files: [{ name: "src/a.ts", additions: 2, deletions: 1 }],
      additions: 2,
      deletions: 1,
    });
    expect(editsBetween(items, 2_000, null)?.files).toHaveLength(2);
    expect(editsBetween(items, 4_000, null)).toBe(null);
  });

  it("says a failure is being worked on, never that it is fixed, until a run passes", () => {
    const failed = run({ status: "failed", failed: 3, endedAt: 2_000 });
    expect(testsHeadline([failed], [])).toEqual({ kind: "failed", failed: 3 });
    expect(testsHeadline([failed], items)).toMatchObject({ kind: "working", failed: 3 });
    const rerun = run({ id: "r2", status: "running", startedAt: 3_000, endedAt: null });
    expect(testsHeadline([failed, rerun], items)).toEqual({ kind: "running", failed: 0 });
    const passed = run({ id: "r2", startedAt: 3_000, endedAt: 4_000 });
    expect(testsHeadline([failed, passed], items)).toMatchObject({
      kind: "passed",
      afterRerun: true,
      edits: { additions: 2, deletions: 1 },
    });
    expect(testsHeadline([run({ status: "interrupted" })], [])).toEqual({ kind: "interrupted" });
    expect(testsHeadline([], [])).toBe(null);
  });

  it("names the file with the most failures", () => {
    expect(
      worstFile(
        run({
          files: [
            { name: "a/one.test.ts", total: 2, results: "fp", durationMs: 0 },
            { name: "a/two.test.ts", total: 2, results: "ff", durationMs: 0 },
          ],
        }),
      ),
    ).toBe("two.test.ts");
    expect(worstFile(run())).toBe(null);
  });
});

describe("pace", () => {
  it("asks each second only while a run moves, and never off screen", () => {
    expect(testsPollDelay([{ runs: [run({ status: "running" })] }], true)).toBe(1_000);
    expect(testsPollDelay([{ runs: [run()] }], true)).toBe(15_000);
    expect(testsPollDelay([{ runs: [run({ status: "running" })] }], false)).toBe(null);
  });

  it("keeps the chat card for a while after the run ends", () => {
    expect(cardRun([run({ endedAt: 1_000 })], 1_000 + 60_000)).not.toBe(null);
    expect(cardRun([run({ endedAt: 1_000 })], 1_000 + 11 * 60_000)).toBe(null);
    expect(cardRun([run({ status: "running", endedAt: null })], 10 ** 12)).not.toBe(null);
  });
});

describe("CI counts", () => {
  it("adds up jobs, from the summary or else the files", () => {
    expect(
      ciTotals([
        {
          files: [{ name: "a", tests: 3, failed: 0, skipped: 0 }],
          summary: { passed: 3, failed: 0, skipped: 0 },
          truncated: false,
        },
        null,
        {
          files: [{ name: "b", tests: 4, failed: 1, skipped: 1 }],
          summary: null,
          truncated: false,
        },
      ]),
    ).toEqual({ files: 2, passed: 5, failed: 1, skipped: 1 });
    expect(ciTotals([null])).toBe(null);
  });

  it("reads only finished jobs that test", () => {
    expect(isTestJob({ name: "Test server part (3)", status: "passed" })).toBe(true);
    expect(isTestJob({ name: "Test web", status: "running" })).toBe(false);
    expect(isTestJob({ name: "Format, lint, knip, typecheck", status: "passed" })).toBe(false);
  });
});
