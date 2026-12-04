import "../../index.css";

import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ActionsTestRun,
  type ActionsTestsResult,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  data: null as unknown,
  changes: [] as ReadonlyArray<unknown>,
  refreshes: 0,
  navigations: [] as Array<unknown>,
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => async (to: unknown) => {
    state.navigations.push(to);
  }) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    serverConfig: { environment: { capabilities: { actionsTests: true } } },
  })) as never,
}));
vi.mock(import("../vzn/useAgentWorkspace"), async (original) => ({
  ...(await original()),
  useVznAgents: (() => ({ agents: [] })) as never,
}));
vi.mock(import("./useTestEdits"), () => ({
  useThreadFileChanges: (() => state.changes) as never,
}));
vi.mock(import("~/state/actions"), async (original) => ({
  ...(await original()),
  useActionsTestsOf: ((ids: ReadonlyArray<string>) =>
    ids.map((environmentId) => ({ environmentId, data: state.data }))) as never,
  refreshActionsTestsOf: () => {
    state.refreshes++;
  },
  useActionsTests: ((target: unknown) => ({
    data: target === null ? null : state.data,
    error: null,
    refresh: () => {},
  })) as never,
  refreshActionsTests: () => {
    state.refreshes++;
  },
}));

import { VznLiveTestsCard } from "../vzn/VznLiveTestsCard";
import { ActionsTestsView } from "./ActionsTestsView";

const ENV = EnvironmentId.make("env-1");
const THREAD = ThreadId.make("thread-1");
const NOW = 1_800_000_000_000;
/** Dates read `NOW` for the test that holds it. */
function frozenDate(): Disposable {
  vi.setSystemTime(NOW);
  return { [Symbol.dispose]: () => void vi.useRealTimers() };
}

const files = [
  {
    name: "apps/web/src/components/vzn/VznUpdateCards.test.tsx",
    total: 70,
    results: "p".repeat(52),
    durationMs: 18_600,
  },
  {
    name: "apps/web/src/components/vzn/VznLiveActivityCard.test.tsx",
    total: 31,
    results: "p".repeat(31),
    durationMs: 7_900,
  },
  {
    name: "apps/web/src/components/vzn/VznLeadCards.test.tsx",
    total: 25,
    results: "pppppppfppppppfppppfppppp",
    durationMs: 3_100,
  },
  {
    name: "apps/web/src/components/vzn/ProjectSettingsDialog.test.tsx",
    total: 6,
    results: "pppppp",
    durationMs: 3_600,
  },
  {
    name: "packages/shared/src/artifactDocument.test.ts",
    total: 2,
    results: "pp",
    durationMs: 800,
  },
  { name: "packages/shared/src/modDocument.test.ts", total: 1, results: "p", durationMs: 400 },
];

const run = (over: Partial<ActionsTestRun> = {}): ActionsTestRun => ({
  id: "run-1",
  status: "running",
  startedAt: NOW - 20_000,
  endedAt: null,
  passed: 119,
  failed: 3,
  skipped: 0,
  total: 135,
  capped: false,
  files,
  failures: [
    {
      file: "apps/web/src/components/vzn/VznLeadCards.test.tsx",
      name: "lead cards > keeps the summary",
    },
  ],
  perSecond: [0, 1, 3, 6, 9, 9, 8, 12, 14, 9, 6, 5, 7, 8, 6, 5, 4, 6, 7, 5],
  ...over,
});

const answer = (
  runs: ReadonlyArray<ActionsTestRun>,
  title = "Cards work in every chat",
): ActionsTestsResult => ({
  at: NOW,
  threads: [{ threadId: THREAD, projectId: ProjectId.make("p"), title, version: 1, runs }],
});

function setup(runs: ReadonlyArray<ActionsTestRun>, changes: ReadonlyArray<unknown> = []) {
  Object.assign(state, { data: answer(runs), changes, refreshes: 0, navigations: [] });
}

const view = (grouped = false) => (
  <ActionsTestsView
    environmentIds={[ENV]}
    selected={undefined}
    grouped={grouped}
    onGroupedChange={() => {}}
    onSelect={() => {}}
  />
);

const failedRun = run({
  status: "failed",
  endedAt: NOW - 60_000,
  startedAt: NOW - 90_000,
  passed: 132,
  files: files.map((file) => ({ ...file, results: file.results.padEnd(file.total, "p") })),
});
const edit = {
  fileName: "apps/web/src/components/vzn/VznLeadCards.tsx",
  additions: 6,
  deletions: 2,
  at: NOW - 30_000,
};

describe("live tests", () => {
  it("shows each test as a dot, failures as diamonds and counted in words", async () => {
    using _date = frozenDate();
    setup([run()]);
    await page.viewport(1_100, 900);
    await using screen = await render(view());
    await expect.element(screen.getByRole("heading", { name: "Running tests" })).toBeVisible();
    await expect.element(screen.getByText("119 passed")).toBeVisible();
    await expect.element(screen.getByText("3 failed").first()).toBeVisible();
    // The failed file says how many failed, in words beside its dots.
    const list = screen.container.querySelector("[aria-label='Test files']")!;
    const failedRow = [...list.children].find((row) =>
      row.textContent?.includes("VznLeadCards.test.tsx"),
    );
    expect(failedRow?.querySelector(".text-destructive")?.textContent).toBe("3 failed");
    expect(list.querySelectorAll(".rotate-45")).toHaveLength(3);
    expect(screen.container.textContent).toContain("52 of 70 done, 0 failed");
    // One test runs; it is the only thing that moves.
    expect(screen.container.querySelectorAll(".motion-safe\\:visible-animate-pulse")).toHaveLength(
      1,
    );
    await page.screenshot({ path: "__screenshots__/01-tests-running-light.png" });
  });

  it("says the agent is working on failures after a failed run, and never that they are fixed", async () => {
    using _date = frozenDate();
    setup([failedRun], [edit]);
    document.documentElement.classList.add("dark");
    try {
      await page.viewport(1_100, 900);
      await using screen = await render(view());
      await expect
        .element(screen.getByRole("heading", { name: "Working on 3 failed tests" }))
        .toBeVisible();
      expect(screen.container.textContent).not.toMatch(/fixed/i);
      const timeline = screen.container.querySelector("[aria-label='Runs and edits']")!;
      expect(timeline.textContent).toContain("VznLeadCards.tsx");
      expect(timeline.textContent).toContain("+6");
      await page.screenshot({ path: "__screenshots__/02-tests-editing-dark.png" });
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("marks tests that failed before and pass on the rerun", async () => {
    using _date = frozenDate();
    const passed = run({
      id: "run-2",
      status: "passed",
      startedAt: NOW - 20_000,
      endedAt: NOW - 5_000,
      passed: 135,
      failed: 0,
      files: files.map((file) =>
        file.name.endsWith("VznLeadCards.test.tsx")
          ? { ...file, results: "ppppppprppppppprppppppppp" }
          : { ...file, results: file.results.padEnd(file.total, "p") },
      ),
      failures: [],
    });
    setup([failedRun, passed], [edit]);
    await using screen = await render(view());
    await expect.element(screen.getByRole("heading", { name: "All tests passed" })).toBeVisible();
    const list = screen.container.querySelector("[aria-label='Test files']")!;
    expect(list.querySelectorAll(".ring-destructive\\/70")).toHaveLength(2);
    await expect.element(screen.getByText("Run 2")).toBeVisible();
  });

  it("groups files by folder", async () => {
    using _date = frozenDate();
    setup([run()]);
    await using screen = await render(view(true));
    await expect.element(screen.getByText("apps/web/", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("packages/shared/", { exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain("modDocument.test.ts");
  });

  it("folds a huge run so the page stays light", async () => {
    using _date = frozenDate();
    const many = Array.from({ length: 300 }, (_, index) => ({
      name: `src/f${index}.test.ts`,
      total: 2_000,
      results: "p".repeat(2_000),
      durationMs: 1,
    }));
    setup([run({ files: many })]);
    await using screen = await render(view());
    await expect.element(screen.getByRole("button", { name: "Show 260 more" })).toBeVisible();
    expect(screen.container.querySelectorAll("[aria-label='Test files'] > li")).toHaveLength(40);
    // 2,000 tests a row fold into at most 240 dots.
    const dots = screen.container.querySelector(
      "[aria-label='Test files'] > li span[aria-hidden].flex",
    );
    expect(dots?.children.length).toBeLessThanOrEqual(240);
  });

  it("asks again each second only while a run moves", async () => {
    using _timers = fakeTimers();
    vi.setSystemTime(NOW);
    setup([run()]);
    await using _running = await render(view());
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state.refreshes).toBe(3);
  });
});

describe("chat card", () => {
  const card = () => (
    <VznLiveTestsCard environmentId={ENV} threadId={THREAD} title="Cards work in every chat" />
  );

  it("shows the thread's running tests and opens them", async () => {
    using _date = frozenDate();
    setup([run()]);
    await page.viewport(700, 400);
    await using screen = await render(card());
    await expect.element(screen.getByRole("status")).toHaveTextContent("Running tests");
    await expect.element(screen.getByText("3 failed in VznLeadCards.test.tsx")).toBeVisible();
    await page.screenshot({ path: "__screenshots__/03-chat-card-running.png" });
    await screen.getByRole("button", { name: "Open tests" }).click();
    expect(state.navigations).toEqual([
      { to: "/actions", search: { view: "tests", tests: "env-1:thread-1" } },
    ]);
  });

  it("shows the edits after a failed run, then nothing once the run is old", async () => {
    using _date = frozenDate();
    setup([failedRun], [edit]);
    await using screen = await render(card());
    await expect.element(screen.getByRole("status")).toHaveTextContent("Working on 3 failed tests");
    await expect.element(screen.getByText("+6")).toBeVisible();
    await page.screenshot({ path: "__screenshots__/04-chat-card-editing.png" });
    setup([run({ status: "passed", endedAt: NOW - 20 * 60_000 })]);
    await using old = await render(card());
    expect(old.container.textContent).toBe("");
  });
});
