import "~/index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ActionsReleaseResult } from "@t3tools/contracts";
import type { ReleaseCard } from "@t3tools/shared/leadCards";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { at, job, NOW, run } from "../actions/actionsTestFixtures";
import { TimelineRowCtx } from "../chat/timelineRowContext";

const ENV = EnvironmentId.make("env");
const world = vi.hoisted(() => ({
  answer: null as unknown,
  jobs: new Map<number, ReadonlyArray<unknown>>(),
  asked: [] as Array<unknown>,
  reads: 0,
  jobReads: [] as Array<number>,
  capable: true,
  phase: "connected",
  listeners: new Set<() => void>(),
}));

vi.mock(import("~/state/actions"), async (original) => ({
  ...(await original()),
  useActionsRelease: ((target: unknown) => {
    const answer = useSyncExternalStore(
      (listener) => {
        world.listeners.add(listener);
        return () => world.listeners.delete(listener);
      },
      () => world.answer,
    );
    if (target !== null) world.asked.push(target);
    return {
      data: target === null ? null : answer,
      isPending: false,
      dataUpdatedAt: 0,
    };
  }) as never,
  useActionsJobsOf: ((targets: ReadonlyArray<{ input: { runId: number } }>) =>
    targets.map(({ input }) => {
      const jobs = world.jobs.get(input.runId);
      return jobs === undefined ? null : { jobs, truncated: false, quota: null };
    })) as never,
  refreshActionsRelease: () => {
    world.reads += 1;
  },
  refreshActionsJobs: ({ input }) => {
    world.jobReads.push(input.runId);
  },
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [ENV, { environment: { capabilities: { actionsRelease: world.capable } } }],
    ])) as never,
}));
vi.mock(import("~/state/presentation"), async (original) => ({
  ...(await original()),
  useEnvironmentPresentation: (() => ({
    presentation: { connection: { phase: world.phase } },
  })) as never,
}));

import { VznReleaseCard } from "./VznReleaseCard";

const SHA = "0917a170".padEnd(40, "0");
const CARD: ReleaseCard = {
  type: "release",
  version: "0.5.17",
  state: "progress",
  summary: "Merged into main. Builds are next.",
  steps: [
    { id: "notes", state: "done" },
    { id: "checks", state: "done" },
    { id: "draft", state: "todo" },
    { id: "identity", state: "todo" },
    { id: "publish", state: "todo" },
  ],
  commit: `https://github.com/o/app/commit/${SHA}`,
  link: "https://github.com/o/site/releases",
  builds: [
    { os: "mac", on: "local", state: "building", startedAt: at(-300) },
    { os: "windows", on: "github", state: "waiting" },
  ],
};
const BUILD_STEPS = [
  ["Set up job", "passed"],
  ["Checkout", "passed"],
  ["Import macOS signing certificate", "skipped"],
  ["Build desktop artifact", "running"],
  ["Upload build artifacts", "waiting"],
] as const;
const ciRun = (status: "running" | "passed" = "running") =>
  run({ id: 1, status, completedAt: status === "passed" ? at(-10) : null });
const windowsRun = () =>
  run({
    id: 2,
    workflowId: 8,
    workflow: "Release VZN desktop",
    event: "workflow_dispatch",
    status: "running",
    completedAt: null,
  });
const answer = (over: Partial<ActionsReleaseResult> = {}): ActionsReleaseResult => ({
  commit: { runs: [windowsRun(), ciRun()], readAt: NOW, error: null },
  release: { found: null, readAt: NOW, error: null },
  quota: null,
  ...over,
});
const release = (state: "draft" | "published") => ({
  found: {
    tag: "v0.5.17",
    state,
    url: "https://github.com/o/site/releases",
    publishedAt: state === "published" ? at(0) : null,
    files: ["VZN-arm64.dmg", "VZN-x64.exe"],
  },
  readAt: NOW,
  error: null,
});

function setup(over: Partial<typeof world> = {}) {
  Object.assign(world, {
    answer: answer(),
    jobs: new Map([
      [1, [job(), job({ id: 101, name: "Test web", status: "running", completedAt: null })]],
      [
        2,
        [
          job({
            id: 200,
            name: "Build win-x64",
            status: "running",
            startedAt: at(-90),
            completedAt: null,
            steps: BUILD_STEPS.map(([name, status], index) => ({
              number: index + 1,
              name,
              status,
              startedAt: status === "waiting" ? null : at(-90),
              completedAt: status === "passed" ? at(-60) : null,
            })),
          }),
        ],
      ],
    ]),
    asked: [],
    reads: 0,
    jobReads: [],
    capable: true,
    phase: "connected",
    ...over,
  });
}

const show = (card: ReleaseCard = CARD, written = at(-60)) =>
  render(
    <TimelineRowCtx.Provider
      value={
        {
          threadRef: scopeThreadRef(ENV, ThreadId.make("lead")),
          activeThreadEnvironmentId: ENV,
          timestampFormat: "24-hour",
        } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"]
      }
    >
      <div className="bg-background p-4 text-foreground" style={{ width: 640 }}>
        <VznReleaseCard card={card} history={{ history: [card], at: written }} />
      </div>
    </TimelineRowCtx.Provider>,
  );

const article = () => document.querySelector<HTMLElement>('[data-lead-card="release"]');
const step = (id: string) => document.querySelector<HTMLElement>(`[data-step="${id}"]`);
const tile = (os: string) => document.querySelector<HTMLElement>(`[data-release-build="${os}"]`);
const push = (next: unknown) =>
  act(() => {
    world.answer = next;
    for (const listener of world.listeners) listener();
  });

it("shows main's checks and both builds, and says whose word each is", async () => {
  setup();
  await using _screen = await show();
  await vi.waitFor(() => expect(tile("windows")?.dataset.buildState).toBe("building"));
  expect(step("checks")?.textContent).toContain("1 of 2 jobs done");
  expect(step("builds")?.textContent).toContain("0 of 2 built");
  expect(tile("windows")?.dataset.buildSource).toBe("run");
  expect(tile("mac")?.textContent).toContain("reported");
  // The agent gave only a start, so no time runs for it.
  expect(tile("mac")?.textContent).not.toMatch(/\d+[ms]/);
  const sources = document.querySelector("[data-release-sources]")?.textContent;
  expect(sources).toContain(
    "Live from GitHub: checks of main at 0917a170 in o/app, Windows build.",
  );
  expect(sources).toContain("Mac build are reported by the agent");
  expect(world.asked.at(-1)).toEqual({
    environmentId: ENV,
    input: {
      host: "github.com",
      commit: { repository: "o/app", sha: SHA },
      release: { repository: "o/site", version: "0.5.17" },
    },
  });
});

it("turns to Published when GitHub says so, while the agent is still at work", async () => {
  setup();
  await using _screen = await show();
  await inView();
  expect(article()?.dataset.releasePhase).toBe("progress");
  await push(answer({ release: release("draft") }));
  expect(article()?.dataset.releasePhase).toBe("draft");
  await push(answer({ release: release("published") }));
  expect(article()?.dataset.releasePhase).toBe("published");
  expect(step("publish")?.dataset.stepStatus).toBe("done");
  expect(document.querySelector("[data-release-sources]")?.textContent).toContain(
    "release v0.5.17 in o/site",
  );
  expect(article()?.textContent).toContain('Agent said: "Merged into main.');
});

it("opens the builds side by side, with real steps only", async () => {
  setup();
  await using screen = await show();
  await screen.getByRole("button", { name: "Open builds" }).click();
  const column = (os: string) => document.querySelector<HTMLElement>(`[data-build-column="${os}"]`);
  await vi.waitFor(() => expect(column("windows")).not.toBeNull());
  expect(
    [...(column("windows")?.querySelectorAll("li") ?? [])].map((row) => row.dataset.buildStep),
  ).toEqual(["passed", "running", "waiting"]);
  expect(column("mac")?.querySelectorAll("li")).toHaveLength(0);
  expect(column("mac")?.textContent).toContain("Started at ");
});

it("stays the agent's word on an older server and for a card without a commit", async () => {
  for (const [over, card] of [
    [{ capable: false }, CARD],
    [
      { answer: answer({ commit: null }) },
      { ...CARD, commit: undefined, builds: undefined, link: undefined },
    ],
  ] as const) {
    setup(over);
    await using _screen = await show(card);
    await vi.waitFor(() => expect(article()?.textContent).toContain("Reported by the agent"));
    expect(step("checks")?.textContent).toContain("Reported done");
    expect(step("checks")?.dataset.stepStatus).toBe("said");
    expect(world.asked).toEqual([]);
  }
});

it("never calls what it could not read live", async () => {
  setup({
    answer: answer({
      commit: {
        runs: [],
        readAt: null,
        error: { reason: "no-access", detail: "Not in any of your projects." },
      },
      release: { found: null, readAt: null, error: { reason: "failed", detail: "x" } },
    }),
  });
  await using _screen = await show();
  await vi.waitFor(() => expect(world.asked.length).toBeGreaterThan(0));
  expect(step("checks")?.textContent).toContain("Reported done");
  expect(article()?.textContent).not.toContain("Live from GitHub");
});

it("does not call the agent's own Published green", async () => {
  setup({ answer: answer({ commit: null, release: { found: null, readAt: NOW, error: null } }) });
  await using _screen = await show({ ...CARD, state: "published", builds: undefined });
  await vi.waitFor(() => expect(article()?.dataset.releasePhase).toBe("published"));
  expect(article()?.querySelector('[role="status"]')?.className).not.toContain("success");
});

/** The real observer answers on its own time, which fake timers don't move. */
const seenOnScreen = async () => {
  for (let turn = 0; turn < 100 && world.asked.length === 0; turn += 1) {
    await act(() => new Promise<void>((done) => requestAnimationFrameNow(() => done())));
  }
  expect(world.asked.length).toBeGreaterThan(0);
};
const requestAnimationFrameNow = window.requestAnimationFrame.bind(window);
const inView = () => vi.waitFor(() => expect(world.asked.length).toBeGreaterThan(0));

it("asks every 15 s while something runs, once a minute while it waits, and not once it is out", async () => {
  setup();
  using _timers = fakeTimers({ now: NOW });
  await using _screen = await show();
  await seenOnScreen();
  world.reads = 0;
  world.jobReads = [];
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(world.reads).toBe(4);
  expect(world.jobReads.filter((id) => id === 2)).toHaveLength(6);
  world.jobs = new Map([
    [1, [job()]],
    [2, [job({ name: "Build win-x64" })]],
  ]);
  await push(
    answer({
      commit: {
        runs: [{ ...windowsRun(), status: "passed" }, ciRun("passed")],
        readAt: NOW,
        error: null,
      },
    }),
  );
  world.reads = 0;
  world.jobReads = [];
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  expect(world.reads).toBe(2);
  expect(world.jobReads).toEqual([]);
  await push(
    answer({
      commit: { runs: [ciRun("passed")], readAt: NOW, error: null },
      release: release("published"),
    }),
  );
  world.reads = 0;
  await act(() => vi.advanceTimersByTimeAsync(600_000));
  expect(world.reads).toBe(0);
});

it("keeps reading GitHub until GitHub itself says published, not the agent", async () => {
  setup({
    answer: answer({
      commit: { runs: [ciRun("passed")], readAt: NOW, error: null },
      release: release("draft"),
    }),
  });
  using _timers = fakeTimers({ now: NOW });
  await using _screen = await show({ ...CARD, state: "published", builds: undefined });
  await seenOnScreen();
  world.reads = 0;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(world.reads).toBe(4);
  await push(
    answer({
      commit: { runs: [ciRun("passed")], readAt: NOW, error: null },
      release: release("published"),
    }),
  );
  world.reads = 0;
  await act(() => vi.advanceTimersByTimeAsync(600_000));
  expect(world.reads).toBe(0);
});

it("asks nothing while the page is hidden or the card is old and idle", async () => {
  setup();
  using _timers = fakeTimers({ now: NOW });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    await using _screen = await show();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(world.reads).toBe(0);
  } finally {
    visibility.mockRestore();
  }
  setup({ answer: answer({ commit: { runs: [ciRun("passed")], readAt: NOW, error: null } }) });
  await using _old = await show(CARD, at(-90_000));
  await seenOnScreen();
  world.reads = 0;
  await act(() => vi.advanceTimersByTimeAsync(600_000));
  expect(world.reads).toBe(0);
});
