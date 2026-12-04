import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  clockLabel,
  emptyReason,
  estimateSource,
  failedJobs,
  filterChoices,
  filterRuns,
  groupRuns,
  isLowQuota,
  jobMap,
  liveRuns,
  lowestQuota,
  mergeRuns,
  NO_THREAD,
  pollDelay,
  rateLimitEnd,
  timeLeft,
  validateActionsSearch,
  webLink,
} from "./actions.logic";
import { answer, at, job, NOW, repository, run, thread } from "./actionsTestFixtures";

const pageRuns = (...runs: Parameters<typeof answer>[0]) => mergeRuns([answer(runs)]);

describe("validateActionsSearch", () => {
  it("drops what is not a known filter", () => {
    expect(
      validateActionsSearch({ repository: "owner/app", branch: 4, status: "exploded", run: "" }),
    ).toEqual({
      repository: "owner/app",
      branch: undefined,
      status: undefined,
      thread: undefined,
      run: undefined,
    });
  });

  it("keeps a crew thread's long id whole", () => {
    const tests = `env-1:thread:delegated-task:${"command%3Amcp%3A".repeat(30)}`;
    expect(validateActionsSearch({ view: "tests", tests })).toMatchObject({ view: "tests", tests });
  });
});

describe("mergeRuns", () => {
  it("shows a run two environments read once, with the threads of both, newest run first", () => {
    const other = EnvironmentId.make("env-2");
    const runs = mergeRuns([
      answer([run({ id: 1, createdAt: at(-900), threads: [thread()] })]),
      answer(
        [
          run({ id: 2, createdAt: at(-10) }),
          run({
            id: 1,
            repository: "Owner/App",
            threads: [thread({ threadId: ThreadId.make("t-2") })],
          }),
        ],
        { environmentId: other },
      ),
    ]);
    expect(runs.map(({ id }) => id)).toEqual([2, 1]);
    expect(
      runs[1]!.threads.map(({ environmentId, threadId }) => [environmentId, threadId]),
    ).toEqual([
      ["env-1", "thread-1"],
      ["env-2", "t-2"],
    ]);
  });
});

describe("filters", () => {
  const runs = pageRuns(
    run({ id: 1, status: "waiting", threads: [thread()] }),
    run({ id: 2, status: "running", branch: "fix", createdAt: at(-700) }),
    run({ id: 3, status: "failed", repository: "owner/site", createdAt: at(-800) }),
    run({ id: 4, status: "skipped", branch: null, createdAt: at(-900) }),
  );
  it.each([
    [{}, [1, 2, 3, 4]],
    [{ repository: "owner/site" }, [3]],
    [{ branch: "fix" }, [2]],
    [{ status: "running" }, [1, 2]],
    [{ status: "failed" }, [3]],
    [{ status: "passed" }, []],
    [{ thread: "env-1:thread-1" }, [1]],
    [{ thread: NO_THREAD }, [2, 3, 4]],
    [{ repository: "owner/app", branch: "fix", thread: NO_THREAD }, [2]],
  ] as const)("%j", (filters, ids) => {
    expect(filterRuns(runs, filters).map(({ id }) => id)).toEqual(ids);
  });
  it("offers the branches of the chosen repository, and keeps a chosen branch listed", () => {
    expect(filterChoices(runs, { repository: "owner/site", branch: "gone" })).toEqual({
      repositories: ["owner/app", "owner/site"],
      branches: ["gone", "main"],
      threads: [{ key: "env-1:thread-1", title: "Fix the login page" }],
    });
  });
  it("puts running runs first, then failed, then the rest", () => {
    expect(
      groupRuns(runs).map(({ kind, runs: members }) => [kind, members.map(({ id }) => id)]),
    ).toEqual([
      ["running", [1, 2]],
      ["failed", [3]],
      ["finished", [4]],
    ]);
  });
});

describe("pollDelay", () => {
  const base = { visible: true, live: true, now: NOW, quota: null, retryAt: null };
  const low = { limit: 5_000, remaining: 999, resetAt: NOW + 60_000 };
  it.each([
    ["a run is live", {}, 15_000, 10_000],
    ["the page is hidden", { visible: false }, null, null],
    ["nothing runs", { live: false }, null, null],
    ["few reads are left", { quota: low }, 60_000, 60_000],
    [
      "the low count is from an hour that ended",
      { quota: { ...low, resetAt: NOW } },
      15_000,
      10_000,
    ],
    ["GitHub said to wait", { retryAt: NOW + 90_000 }, 90_000, 90_000],
    ["the wait is over", { retryAt: NOW - 1 }, 15_000, 10_000],
  ])("when %s", (_, over, list, jobs) => {
    expect(pollDelay("list", { ...base, ...over })).toBe(list);
    expect(pollDelay("jobs", { ...base, ...over })).toBe(jobs);
  });
  it("uses the lowest count any environment saw", () => {
    const quota = lowestQuota(
      [
        answer([], { data: { runs: [], repositories: [], quota: { ...low, remaining: 4_000 } } }),
        answer([], { data: { runs: [], repositories: [], quota: low } }),
        answer([], { data: null }),
        // Lower, but from an hour that ended.
        answer([], {
          data: { runs: [], repositories: [], quota: { ...low, remaining: 0, resetAt: NOW } },
        }),
      ],
      NOW,
    );
    expect(quota).toEqual(low);
    expect(isLowQuota(quota, NOW)).toBe(true);
  });
});

describe("liveRuns", () => {
  it("reads the open run and three others, and leaves out runs stuck for a day", () => {
    const runs = pageRuns(
      ...[1, 2, 3, 4, 5].map((id) =>
        run({ id, status: "running", completedAt: null, createdAt: at(-id) }),
      ),
      run({
        id: 6,
        status: "running",
        completedAt: null,
        createdAt: at(0),
        startedAt: at(-90_000),
      }),
    );
    const opened = runs.find(({ id }) => id === 5)!;
    expect(liveRuns(runs, opened, NOW).map(({ id }) => id)).toEqual([5, 1, 2, 3]);
  });
});

describe("emptyReason", () => {
  const withErrors = (
    ...reasons: ReadonlyArray<"signed-out" | "rate-limited" | "no-access" | "failed" | null>
  ) =>
    answer([], {
      data: {
        runs: [],
        repositories: reasons.map((reason) =>
          repository({ error: reason === null ? null : { reason, detail: "why" } }),
        ),
        quota: null,
      },
    });
  it.each([
    ["loading", answer([], { data: null, isPending: true })],
    ["failed", answer([], { data: null, error: "no" })],
    ["no-repositories", withErrors()],
    ["no-runs", withErrors(null, "failed")],
    ["signed-out", withErrors("signed-out", "failed")],
    ["rate-limited", withErrors("rate-limited")],
    ["no-access", withErrors("no-access")],
    ["failed", withErrors("no-access", "failed")],
  ])("%s", (reason, given) => {
    expect(emptyReason([given], [])).toBe(reason);
  });
  it("is null once a run can be shown, whatever else failed", () => {
    expect(emptyReason([withErrors("failed")], pageRuns(run()))).toBeNull();
  });
  it("waits for the last repository GitHub limits", () => {
    const limited = (retryAt: number) =>
      repository({ error: { reason: "rate-limited", detail: "", retryAt } });
    expect(
      rateLimitEnd([
        answer([], { data: { runs: [], repositories: [limited(5), limited(9)], quota: null } }),
      ]),
    ).toBe(9);
    expect(rateLimitEnd([answer([])])).toBeNull();
  });
});

describe("the guess of the time left", () => {
  const live = run({
    id: 9,
    status: "running",
    startedAt: at(-60),
    completedAt: null,
    createdAt: at(-60),
  });
  it("comes from the newest first attempt of the same workflow that passed", () => {
    const runs = pageRuns(
      live,
      run({ id: 8, createdAt: at(-100), status: "failed" }),
      run({ id: 7, createdAt: at(-200), attempt: 2 }),
      run({ id: 6, createdAt: at(-300), workflowId: 99 }),
      run({ id: 5, createdAt: at(-400) }),
    );
    const source = estimateSource(runs, runs[0]!, NOW);
    expect(source?.id).toBe(5);
    expect(timeLeft(runs[0]!, source, NOW)).toBe(240_000);
  });
  it("is absent when nothing passed before, or the run took longer already", () => {
    const [alone] = pageRuns(live);
    expect(estimateSource([alone!], alone!, NOW)).toBeNull();
    expect(timeLeft(alone!, null, NOW)).toBeNull();
    const [long, short] = pageRuns(
      { ...live, startedAt: at(-900) },
      run({ id: 5, createdAt: at(-4_000) }),
    );
    expect(timeLeft(long!, short!, NOW)).toBeNull();
  });
});

describe("jobMap", () => {
  const timeline = { startedAt: at(-100), completedAt: at(0), status: "passed" } as const;
  it("places jobs that ran side by side on one line", () => {
    const { groups, totalMs } = jobMap({
      run: timeline,
      now: NOW,
      jobs: [
        job({ id: 1, name: "A", startedAt: at(-100), completedAt: at(-50) }),
        job({ id: 2, name: "B", startedAt: at(-100), completedAt: at(0) }),
        job({ id: 3, name: "C", startedAt: at(-50), completedAt: at(0) }),
        job({ id: 4, name: "D", startedAt: null, completedAt: null, status: "waiting" }),
      ],
    });
    expect(totalMs).toBe(102_000);
    const bars = groups[0]!.bars;
    expect(bars[0]!.bar!.left).toBe(0);
    expect(bars[1]!.bar!.width).toBeCloseTo(bars[0]!.bar!.width * 2);
    expect(bars[2]!.bar!.left).toBeCloseTo(bars[0]!.bar!.width);
    expect(bars[3]!.bar).toBeNull();
  });
  it("lists failures first and the parts of one job together", () => {
    const { groups } = jobMap({
      run: { ...timeline, status: "failed" },
      now: NOW,
      jobs: [
        job({ id: 1, name: "Lint" }),
        job({ id: 2, name: "Test (1)" }),
        job({ id: 3, name: "Test (2)" }),
        job({ id: 4, name: "Test (3)", status: "failed" }),
        job({ id: 5, name: "Build (mac)" }),
      ],
    });
    expect(
      groups.map(({ name, failed, bars }) => [name, failed, bars.map((bar) => bar.job.id)]),
    ).toEqual([
      [null, true, [4]],
      [null, false, [1, 5]],
      ["Test", false, [2, 3]],
    ]);
  });
  it("shows set-up apart and what an earlier run says is left", () => {
    const running = job({
      status: "running",
      startedAt: at(-100),
      completedAt: null,
      steps: [
        {
          number: 1,
          name: "Set up job",
          status: "passed",
          startedAt: at(-100),
          completedAt: at(-75),
        },
        { number: 2, name: "Run tests", status: "running", startedAt: at(-75), completedAt: null },
      ],
    });
    const { groups } = jobMap({
      run: { ...timeline, status: "running", completedAt: null },
      now: NOW,
      jobs: [running],
      estimates: [job({ startedAt: at(-1_150), completedAt: at(-1_000) })],
    });
    const { bar } = groups[0]!.bars[0]!;
    expect(bar!.setup).toBe(25);
    expect(bar!.estimate).toBeCloseTo(bar!.width / 2);
  });
  it("gives a job kept from an earlier attempt no place on this attempt's line", () => {
    const { groups } = jobMap({
      run: timeline,
      now: NOW,
      jobs: [job({ startedAt: at(-900), completedAt: at(-800) })],
    });
    expect(groups[0]!.bars[0]!.bar).toBeNull();
  });
});

it("calls nothing failed in a cancelled run", () => {
  const jobs = [job({ status: "failed" })];
  expect(failedJobs({ status: "failed" }, jobs)).toHaveLength(1);
  expect(failedJobs({ status: "cancelled" }, jobs)).toEqual([]);
});

it.each([
  ["https://github.com/a/b", "https://github.com/a/b"],
  ["javascript:alert(1)", null],
  ["http://github.com/a", null],
  ["https://github.com/a b", null],
  [null, null],
])("links to %j as %j", (url, link) => {
  expect(webLink(url)).toBe(link);
});

it.each([
  [0, "0:00"],
  [65_000, "1:05"],
  [3_725_000, "1:02:05"],
])("shows %d ms as %s", (ms, label) => {
  expect(clockLabel(ms)).toBe(label);
});
