import type { ActionsRunError } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { jobsReadDue, runsReadDue } from "./actionsPace.ts";

const NOW = Date.parse("2026-12-04T00:00:00Z");
interface Read {
  readonly readAt: number | null;
  readonly failedAt: number | null;
  readonly error: ActionsRunError | null;
  readonly running: boolean;
  readonly lastRunAt: number | null;
  readonly final: boolean;
}
const read = (secondsAgo: number | null, over: Partial<Read> = {}): Read => ({
  readAt: secondsAgo === null ? null : NOW - secondsAgo * 1_000,
  failedAt: null,
  error: null,
  running: false,
  lastRunAt: NOW - 60_000,
  final: false,
  ...over,
});
const low = { limit: 5_000, remaining: 999, resetAt: NOW + 60_000 };
const due = (state: Read, over: object = {}) =>
  runsReadDue(state, { now: NOW, forced: false, quota: null, ...over });

describe("when a repository's runs are read again", () => {
  it.each([
    ["never read", read(null), {}, true],
    ["running, 10 s", read(10, { running: true }), {}, false],
    ["running, 15 s", read(15, { running: true }), {}, true],
    ["idle, 15 s", read(15), {}, false],
    ["idle, 60 s", read(60), {}, true],
    ["quiet for weeks, 60 s", read(60, { lastRunAt: NOW - 30 * 86_400_000 }), {}, false],
    ["no runs at all, 5 min", read(300, { lastRunAt: null }), {}, true],
    ["refresh pressed, 15 s", read(15), { forced: true }, true],
    ["refresh pressed twice", read(1), { forced: true }, false],
    ["few calls left, running, 15 s", read(15, { running: true }), { quota: low }, false],
    ["few calls left, running, 60 s", read(60, { running: true }), { quota: low }, true],
    [
      "the hour has passed",
      read(15, { running: true }),
      { quota: { ...low, resetAt: NOW - 1 } },
      true,
    ],
  ])("%s", (_name, state, input, expected) => {
    expect(due(state, input)).toBe(expected);
  });

  it("waits for GitHub's own time, even when Refresh is pressed", () => {
    const error = { reason: "rate-limited", detail: "", retryAt: NOW + 1 } as const;
    const limited = read(600, { failedAt: NOW - 600_000, error });
    expect(due(limited, { forced: true })).toBe(false);
    expect(due({ ...limited, error: { ...error, retryAt: NOW } })).toBe(true);
    const unknown = { reason: "rate-limited", detail: "" } as const;
    expect(due(read(600, { failedAt: NOW - 59_000, error: unknown }))).toBe(false);
    expect(due(read(600, { failedAt: NOW - 60_000, error: unknown }))).toBe(true);
  });

  it("leaves a failure alone for a while", () => {
    const error = { reason: "failed", detail: "" } as const;
    expect(due(read(null, { failedAt: NOW - 29_000, error }))).toBe(false);
    expect(due(read(null, { failedAt: NOW - 30_000, error }))).toBe(true);
    expect(due(read(null, { failedAt: NOW - 5_000, error }), { forced: true })).toBe(true);
  });
});

describe("when a run's jobs are read again", () => {
  it.each([
    ["never read", read(null), null, true],
    ["just read", read(5), null, false],
    ["10 s ago", read(10), null, true],
    ["few calls left", read(10), low, false],
    ["the run has ended", read(86_400, { final: true }), null, false],
  ])("%s", (_name, state, quota, expected) => {
    expect(jobsReadDue(state, { now: NOW, quota })).toBe(expected);
  });
});
