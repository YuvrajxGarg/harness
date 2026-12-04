// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  TEST_EVENTS_MAX_FILE_BYTES,
  TEST_EVENTS_ROTATE_BYTES,
  parseTestEvent,
} from "@t3tools/shared/testEvents";
import { VznTestReporter, vznTestReporters } from "./vzn-test-reporter.ts";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    NodeFS.rmSync(directory, { recursive: true, force: true });
});

/** The file is named after the SHA-256 of the thread id. */
const fileOf = (threadId: string) =>
  `${NodeCrypto.createHash("sha256").update(threadId).digest("hex").slice(0, 40)}.ndjson`;

function setup(env: NodeJS.ProcessEnv = {}) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-reporter-"));
  directories.push(directory);
  let clock = 1_000;
  const reporter = new VznTestReporter({
    env: { T3CODE_THREAD_ID: "thread-1", VZN_TEST_EVENTS_DIR: directory, ...env },
    now: () => (clock += 10),
  });
  reporter.onInit({ config: { root: "/repo" } });
  const path = NodePath.join(directory, fileOf(env.T3CODE_THREAD_ID ?? "thread-1"));
  const events = () =>
    (NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => parseTestEvent(line));
  return { reporter, path, events, directory };
}

const module = (moduleId: string, tests: number) => ({
  moduleId,
  children: { allTests: () => Array.from({ length: tests }) },
});
const testCase = (fullName: string, state: string, owner: ReturnType<typeof module>) => ({
  fullName,
  module: owner,
  result: () => ({ state }),
  diagnostic: () => ({ duration: 3.4 }),
});

describe("VznTestReporter", () => {
  it("writes each file and test as it finishes, with paths inside the root only", () => {
    const { reporter, events } = setup();
    const inside = module("/repo/apps/web/src/a.test.ts", 2);
    const outside = module("/Users/me/elsewhere/b.test.ts", 1);
    reporter.onTestRunStart();
    reporter.onTestModuleCollected(inside);
    reporter.onTestModuleCollected(outside);
    reporter.onTestCaseResult(testCase("a one", "passed", inside));
    reporter.onTestCaseResult(testCase("a two", "failed", inside));
    reporter.onTestCaseResult(testCase("b one", "skipped", outside));
    reporter.onTestRunEnd([], [], "passed");
    const written = events();
    expect(written.every((event) => event !== null)).toBe(true);
    expect(written.map((event) => event?.k)).toEqual([
      "start",
      "file",
      "file",
      "test",
      "test",
      "test",
      "end",
    ]);
    expect(written[1]).toMatchObject({ f: "apps/web/src/a.test.ts", n: 2, i: 0 });
    expect(written[2]).toMatchObject({ f: "b.test.ts", i: 1 });
    // Only a failed test's name is written.
    expect(written[3]).not.toHaveProperty("t");
    expect(written[4]).toMatchObject({ s: "f", t: "a two", d: 3 });
    // A failure turns the run failed, whatever Vitest's own reason.
    expect(written[6]).toMatchObject({ k: "end", s: "failed" });
  });

  it("writes nothing outside a VZN thread, or in CI", () => {
    expect(vznTestReporters(["default"], {})).toEqual(["default"]);
    expect(vznTestReporters(["default"], { CI: "true", T3CODE_THREAD_ID: "t" })).toEqual([
      "default",
    ]);
    expect(vznTestReporters(["default"], { T3CODE_THREAD_ID: "a\nb" })).toEqual(["default"]);
    expect(vznTestReporters(["default"], { T3CODE_THREAD_ID: "t" })).toHaveLength(2);
    const { reporter, events } = setup({ T3CODE_THREAD_ID: "" });
    reporter.onTestRunStart();
    reporter.onTestRunEnd([], [], "passed");
    expect(events()).toEqual([]);
  });

  it("follows a crew thread, whose id is no file name", () => {
    const threadId =
      "thread:delegated-task:command%3Amcp%3At3-code%3Adelegate_task%3A0123456789abcdef";
    const { reporter, events } = setup({ T3CODE_THREAD_ID: threadId });
    reporter.onTestRunStart();
    reporter.onTestRunEnd([], [], "passed");
    expect(events().map((event) => event?.k)).toEqual(["start", "end"]);
  });

  it("never writes into, or empties, a file a link in its place points to", () => {
    const { reporter, path, directory } = setup();
    const target = NodePath.join(directory, "target.txt");
    for (const size of [10, TEST_EVENTS_ROTATE_BYTES + 1]) {
      const content = "k".repeat(size);
      NodeFS.writeFileSync(target, content);
      NodeFS.rmSync(path, { force: true });
      NodeFS.symlinkSync(target, path);
      reporter.onTestRunStart();
      reporter.onTestCaseResult(testCase("x", "passed", module("/repo/a.test.ts", 1)));
      reporter.onTestRunEnd([], [], "passed");
      expect(NodeFS.readFileSync(target, "utf8")).toBe(content);
    }
  });

  it("writes nothing when its folder is a link", () => {
    const { directory } = setup();
    const linked = NodePath.join(directory, "linked");
    NodeFS.symlinkSync(directory, linked);
    const reporter = new VznTestReporter({
      env: { T3CODE_THREAD_ID: "thread-1", VZN_TEST_EVENTS_DIR: linked },
    });
    reporter.onTestRunStart();
    reporter.onTestRunEnd([], [], "passed");
    expect(NodeFS.existsSync(NodePath.join(directory, fileOf("thread-1")))).toBe(false);
  });

  it("starts a large file again at the next run", () => {
    const { reporter, path, events } = setup();
    NodeFS.writeFileSync(path, `${"x".repeat(TEST_EVENTS_ROTATE_BYTES + 1)}\n`);
    reporter.onTestRunStart();
    reporter.onTestRunEnd([], [], "passed");
    expect(events().map((event) => event?.k)).toEqual(["start", "end"]);
  });

  it("stops at the size limit, and still writes the end", () => {
    const { reporter, path, events } = setup();
    const owner = module("/repo/a.test.ts", 1);
    reporter.onTestRunStart();
    const name = "n".repeat(150);
    // About 250 bytes each: 50,000 of them pass the limit.
    for (let index = 0; index < 50_000; index++) {
      reporter.onTestCaseResult(testCase(`${name}${index}`, "failed", owner));
    }
    reporter.onTestRunEnd([], [], "failed");
    expect(NodeFS.statSync(path).size).toBeLessThanOrEqual(TEST_EVENTS_MAX_FILE_BYTES + 200);
    const kinds = events().map((event) => event?.k);
    expect(kinds).toContain("cap");
    expect(kinds.at(-1)).toBe("end");
  });

  it("never fails the tests when it cannot write", () => {
    const { reporter, directory } = setup();
    NodeFS.chmodSync(directory, 0o500);
    try {
      reporter.onTestRunStart();
      reporter.onTestCaseResult(testCase("x", "passed", module("/repo/a.test.ts", 1)));
      expect(() => reporter.onTestRunEnd([], [], "passed")).not.toThrow();
    } finally {
      NodeFS.chmodSync(directory, 0o700);
    }
  });
});
