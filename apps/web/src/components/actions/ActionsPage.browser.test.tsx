import "../../index.css";

import { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";

type Search = Record<string, string | undefined>;
const state = vi.hoisted(() => ({
  search: {} as Search,
  listeners: new Set<() => void>(),
  goneTo: [] as Array<unknown>,
  environments: [] as Array<unknown>,
  answers: [] as ReadonlyArray<unknown>,
  jobs: new Map<number, unknown>(),
  log: {} as Record<string, unknown>,
  logReads: [] as Array<number>,
  jobReads: [] as Array<number>,
  refreshes: [] as Array<boolean>,
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => async (to: { to?: string; search?: (current: Search) => Search }) => {
    if (typeof to.search !== "function") {
      state.goneTo.push(to);
      return;
    }
    state.search = to.search(state.search);
    for (const listener of state.listeners) listener();
  }) as never,
  useSearch: (() =>
    useSyncExternalStore(
      (listener) => {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
      },
      () => state.search,
    )) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments: state.environments })) as never,
}));
vi.mock(import("../vzn/useAgentWorkspace"), async (original) => ({
  ...(await original()),
  useVznAgents: (() => ({ agents: [] })) as never,
}));
vi.mock(import("~/state/actions"), async (original) => {
  const query = (data: unknown) => ({ data, error: null, refresh: () => {} });
  return {
    ...(await original()),
    useActionsLists: (() => state.answers) as never,
    useActionsJobs: ((target: { input: { runId: number } } | null) =>
      query(target === null ? null : (state.jobs.get(target.input.runId) ?? null))) as never,
    useActionsJobsOf: ((targets: ReadonlyArray<{ input: { runId: number } }>) =>
      targets.map(({ input }) => state.jobs.get(input.runId) ?? null)) as never,
    useActionsJobLog: ((target: { input: { jobId: number } }) => {
      state.logReads.push(target.input.jobId);
      return { ...query(null), ...state.log };
    }) as never,
    refreshActionsLists: (_: unknown, { force }: { readonly force: boolean }) => {
      state.refreshes.push(force);
    },
    refreshActionsJobs: ({ input }) => {
      state.jobReads.push(input.runId);
    },
  };
});

import { ActionsPage } from "./ActionsPage";
import { answer, at, job, NOW, repository, run, thread } from "./actionsTestFixtures";

const environment = (id: string, actions: boolean) => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  serverConfig: { environment: { capabilities: { actions } } },
});
const jobsOf = (...jobs: ReadonlyArray<ReturnType<typeof job>>) => ({
  jobs,
  truncated: false,
  quota: null,
});
const showing = (
  over: Parameters<typeof repository>[0],
  runs: Parameters<typeof answer>[0] = [],
) => [answer(runs, { data: { runs, repositories: [repository(over)], quota: null } })];

function setup() {
  Object.assign(state, {
    search: {},
    goneTo: [],
    environments: [environment("env-1", true)],
    answers: [],
    jobs: new Map(),
    log: { data: { lines: ["first line", "##[error] it broke"], truncated: true } },
    logReads: [],
    jobReads: [],
    refreshes: [],
  });
}

async function show(width = 1_200) {
  await page.viewport(width, 800);
  return render(<ActionsPage />);
}

describe("the page without runs", () => {
  it.each([
    [
      "while loading",
      () => [answer([], { data: null, isPending: true })],
      "Reading workflow runs…",
    ],
    [
      "after a failed read",
      () => [answer([], { data: null, error: "Server said no" })],
      "Server said no",
    ],
    [
      "signed out",
      () => showing({ error: { reason: "signed-out", detail: "" } }),
      "Open source control settings",
    ],
    [
      "over the limit",
      () => showing({ error: { reason: "rate-limited", detail: "", retryAt: NOW + 600_000 } }),
      "GitHub's hourly limit is used up",
    ],
    [
      "without access",
      () => showing({ error: { reason: "no-access", detail: "Ask an owner for access." } }),
      "Ask an owner for access.",
    ],
    [
      "without repositories",
      () => [answer([], { data: { runs: [], repositories: [], quota: null } })],
      "No GitHub repositories",
    ],
    ["without runs", () => [answer([])], "No workflow runs yet"],
  ])("says so %s", async (_, answers, text) => {
    setup();
    state.answers = answers();
    await using screen = await show();
    await expect.element(screen.getByText(text, { exact: false })).toBeVisible();
  });

  it("asks for a newer server instead of showing a broken page", async () => {
    setup();
    state.environments = [environment("env-1", false)];
    await using screen = await show();
    await expect.element(screen.getByText("Actions needs a newer VZN server")).toBeVisible();
  });

  it("reads again on Retry, past what the server holds", async () => {
    setup();
    // Read later than any clock: the click's focus must not read again, only Retry.
    state.answers = [answer([], { data: null, error: "no", updatedAt: Number.MAX_SAFE_INTEGER })];
    await using screen = await show();
    await screen.getByRole("button", { name: "Retry" }).click();
    expect(state.refreshes).toEqual([true]);
  });
});

describe("the runs", () => {
  it("opens the failed run with its failed step and log first", async () => {
    setup();
    state.answers = [
      answer([
        run({ id: 1, title: "Passed run" }),
        run({
          id: 2,
          title: "Broken run",
          status: "failed",
          createdAt: at(-900),
          threads: [thread()],
        }),
      ]),
    ];
    state.jobs.set(
      2,
      jobsOf(
        job({ id: 1, name: "Lint" }),
        job({
          id: 2,
          name: "Test",
          status: "failed",
          url: "https://github.com/owner/app/actions/runs/2/job/2",
          steps: [
            {
              number: 1,
              name: "Run <b>tests</b>",
              status: "failed",
              startedAt: at(-500),
              completedAt: at(-300),
            },
          ],
        }),
        job({ id: 3, name: "Types", status: "failed" }),
      ),
    );
    await using screen = await show();
    await expect.element(screen.getByRole("heading", { name: "Broken run" })).toBeVisible();
    await expect.element(screen.getByText("Test, step “Run <b>tests</b>”")).toBeVisible();
    await expect
      .element(screen.getByRole("region", { name: "Log of Test" }))
      .toHaveTextContent("first line ##[error] it broke");
    // Only the first failure's log is read until the reader asks.
    expect(new Set(state.logReads)).toEqual(new Set([2]));
    await screen.getByRole("button", { name: "Show the last lines" }).click();
    expect(new Set(state.logReads)).toEqual(new Set([2, 3]));
    await expect
      .element(screen.getByRole("link", { name: "Open full log" }).first())
      .toHaveAttribute("href", "https://github.com/owner/app/actions/runs/2/job/2");
    await expect.element(screen.getByText("Same commit as its pull request #42")).toBeVisible();
    await screen.getByRole("button", { name: "Open thread Fix the login page" }).click();
    expect(state.goneTo).toMatchObject([
      { to: "/$environmentId/$threadId", params: { environmentId: "env-1", threadId: "thread-1" } },
    ]);
  });

  it("claims no thread it does not know", async () => {
    setup();
    state.answers = [answer([run()])];
    await using screen = await show();
    await expect.element(screen.getByText("VZN knows no thread for this run.")).toBeVisible();
  });

  it("moves through runs by arrow key, opens one by Enter, and opens a job's steps", async () => {
    setup();
    state.answers = [
      answer([run({ id: 1, title: "One" }), run({ id: 2, title: "Two", createdAt: at(-900) })]),
    ];
    state.jobs.set(
      2,
      jobsOf(
        job({
          steps: [
            {
              number: 1,
              name: "Compile",
              status: "passed",
              startedAt: at(-5),
              completedAt: at(-1),
            },
          ],
        }),
      ),
    );
    await using screen = await show();
    const rows = screen.getByRole("navigation", { name: "Workflow runs" }).getByRole("button");
    (rows.nth(0).element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows.nth(1)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows.nth(1)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(rows.nth(1)).toHaveAttribute("aria-current", "true");
    await expect.element(rows.nth(0)).not.toHaveAttribute("aria-current");
    const jobRow = screen.getByRole("button", { name: /Build/ });
    await expect.element(jobRow).toHaveAttribute("aria-expanded", "false");
    (jobRow.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(jobRow).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("Compile")).toBeVisible();
  });

  it("filters by status and clears it", async () => {
    setup();
    state.answers = [
      answer([run({ title: "Green" }), run({ id: 2, title: "Red", status: "failed" })]),
    ];
    await using screen = await show();
    const list = screen.getByRole("navigation", { name: "Workflow runs" });
    await screen.getByRole("combobox", { name: "Filter by status" }).click();
    await page.getByRole("option", { name: "Passed" }).click();
    await expect.element(list.getByRole("button", { name: /Green/ })).toBeVisible();
    await expect.element(list.getByRole("button", { name: /Red/ })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Clear" }).click();
    await expect.element(list.getByRole("button", { name: /Red/ })).toBeVisible();
  });

  it("shows either the list or the run on a narrow page, and moves focus between them", async () => {
    setup();
    state.answers = [
      answer([run({ title: "One" }), run({ id: 2, title: "Two", createdAt: at(-900) })]),
    ];
    await using screen = await show(390);
    const row = screen.getByRole("button", { name: /Two/ });
    await expect.element(row).toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "One" })).not.toBeInTheDocument();
    await row.click();
    await expect.element(screen.getByRole("heading", { name: "Two" })).toHaveFocus();
    await expect.element(row).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "All runs" }).click();
    await expect.element(row).toHaveFocus();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });

  it("keeps old runs on screen, with a note, when a repository cannot be read", async () => {
    setup();
    state.answers = showing({ error: { reason: "failed", detail: "GitHub did not answer." } }, [
      run({ title: "Kept" }),
    ]);
    await using screen = await show();
    await expect.element(screen.getByRole("heading", { name: "Kept" })).toBeVisible();
    await expect.element(screen.getByText(/GitHub did not answer/)).toBeVisible();
  });

  it("names the environments that are too old to show", async () => {
    setup();
    state.environments = [environment("env-1", true), environment("old-mac", false)];
    state.answers = [answer([run()])];
    await using screen = await show();
    await expect.element(screen.getByText(/too old: old-mac/)).toBeVisible();
  });
});

describe("reading again", () => {
  const live = () => [
    answer([run({ status: "running", completedAt: null, startedAt: at(-60), createdAt: at(-60) })]),
  ];

  it("reads the list every 15 s and the jobs every 10 s while a run is live, and stops with the page", async () => {
    setup();
    using _timers = fakeTimers({ now: NOW });
    state.answers = live();
    {
      await using _screen = await show();
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(state.refreshes).toEqual([false, false]);
      expect(state.jobReads).toEqual([1, 1, 1]);
    }
    await vi.advanceTimersByTimeAsync(300_000);
    expect(state.refreshes).toHaveLength(2);
    expect(state.jobReads).toHaveLength(3);
  });

  it("shows a release run's builds side by side, and none for another run", async () => {
    setup();
    const jobs = jobsOf(
      job({ id: 1, name: "Build mac-arm64" }),
      job({ id: 2, name: "Build win-x64", status: "failed" }),
      job({ id: 3, name: "Windows tests", status: "failed" }),
    );
    for (const [event, columns] of [
      ["workflow_dispatch", ["mac:built", "windows:failed"]],
      ["pull_request", []],
    ] as const) {
      state.answers = [answer([run({ event, status: "failed" })])];
      state.jobs = new Map([[1, jobs]]);
      await using _screen = await show();
      expect(
        [...document.querySelectorAll<HTMLElement>("[data-build-column]")].map(
          ({ dataset }) => `${dataset.buildColumn}:${dataset.buildState}`,
        ),
      ).toEqual(columns);
    }
  });

  it("reads nothing while no run is live", async () => {
    setup();
    using _timers = fakeTimers({ now: NOW });
    state.answers = [answer([run()])];
    await using _screen = await show();
    await act(() => vi.advanceTimersByTimeAsync(600_000));
    expect(state.refreshes).toEqual([]);
    expect(state.jobReads).toEqual([]);
  });

  it("reads nothing while hidden, and once when it comes back", async () => {
    setup();
    using _timers = fakeTimers({ now: NOW });
    state.answers = live();
    await using _screen = await show();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      await act(() => document.dispatchEvent(new Event("visibilitychange")));
      await act(() => vi.advanceTimersByTimeAsync(600_000));
      expect(state.refreshes).toEqual([]);
      visibility.mockReturnValue("visible");
      await act(() => document.dispatchEvent(new Event("visibilitychange")));
      expect(state.refreshes).toEqual([false]);
    } finally {
      visibility.mockRestore();
    }
  });

  it("waits for GitHub when it said to", async () => {
    setup();
    using _timers = fakeTimers({ now: NOW });
    state.answers = showing(
      { error: { reason: "rate-limited", detail: "", retryAt: NOW + 120_000 } },
      live()[0]!.data!.runs,
    );
    await using _screen = await show();
    await act(() => vi.advanceTimersByTimeAsync(110_000));
    expect(state.refreshes).toEqual([]);
    expect(state.jobReads).toEqual([]);
  });
});
