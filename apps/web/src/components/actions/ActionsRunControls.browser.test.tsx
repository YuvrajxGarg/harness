import "../../index.css";

import { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  answers: [] as ReadonlyArray<unknown>,
  jobs: new Map<number, unknown>(),
  canControlRuns: true as boolean | null,
  capable: true,
  accessAsked: [] as Array<unknown>,
  sent: [] as Array<unknown>,
  reply: { _tag: "Success", value: undefined } as unknown,
  refreshes: [] as Array<boolean>,
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => async () => {}) as never,
  useSearch: (() => ({})) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: EnvironmentId.make("env-1"),
        label: "env-1",
        serverConfig: { environment: { capabilities: { actions: true } } },
      },
    ],
  })) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [
        "env-1",
        { environment: { capabilities: { actions: true, actionsControl: state.capable } } },
      ],
    ])) as never,
}));
vi.mock(import("../vzn/useAgentWorkspace"), async (original) => ({
  ...(await original()),
  useVznAgents: (() => ({ agents: [] })) as never,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => async (value: unknown) => {
    state.sent.push(value);
    return state.reply;
  }) as never,
}));
vi.mock(import("~/state/actions"), async (original) => {
  const query = (data: unknown) => ({ data, error: null, refresh: () => {} });
  return {
    ...(await original()),
    useActionsLists: (() => state.answers) as never,
    useActionsJobs: ((target: { input: { runId: number } } | null) =>
      query(target === null ? null : (state.jobs.get(target.input.runId) ?? null))) as never,
    useActionsJobsOf: (() => []) as never,
    useActionsJobLog: (() => query(null)) as never,
    useActionsAccess: ((target: unknown) => {
      if (target !== null) state.accessAsked.push(target);
      return query(
        target === null || state.canControlRuns === null
          ? null
          : { canControlRuns: state.canControlRuns },
      );
    }) as never,
    refreshActionsLists: (_: unknown, { force }: { readonly force: boolean }) => {
      state.refreshes.push(force);
    },
    refreshActionsJobs: () => {},
  };
});

import { ActionsPage } from "./ActionsPage";
import { answer, at, job, run } from "./actionsTestFixtures";

const jobsOf = (...jobs: ReadonlyArray<ReturnType<typeof job>>) => ({
  jobs,
  truncated: false,
  quota: null,
});

function setup(shown: ReturnType<typeof run>, jobs: ReadonlyArray<ReturnType<typeof job>> = []) {
  Object.assign(state, {
    answers: [answer([shown])],
    jobs: new Map([[shown.id, jobsOf(...jobs)]]),
    canControlRuns: true,
    capable: true,
    accessAsked: [],
    sent: [],
    reply: { _tag: "Success", value: undefined },
    refreshes: [],
  });
}

async function show() {
  await page.viewport(1_200, 800);
  return render(<ActionsPage />);
}

const running = run({
  title: "Checks on main",
  status: "running",
  completedAt: null,
  startedAt: at(-60),
  createdAt: at(-60),
});
const liveJobs = [
  job({ id: 1, name: "Test", status: "running", completedAt: null }),
  job({ id: 2, name: "Lint", status: "passed" }),
  job({ id: 3, name: "Deploy", status: "waiting", startedAt: null, completedAt: null }),
];

describe("rerun and cancel", () => {
  it("asks first, says what stops and that a release waits on main, then cancels once", async () => {
    setup(running, liveJobs);
    // Read later than any clock: the clicks' focus must not read again, only the cancel.
    state.answers = [answer([running], { updatedAt: Number.MAX_SAFE_INTEGER })];
    await using screen = await show();
    await screen.getByRole("button", { name: "Cancel run" }).click();
    expect(state.sent).toEqual([]);
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText("Cancel this run?")).toBeVisible();
    await expect
      .element(dialog.getByText(/1 running and 1 waiting jobs of CI · main stop/))
      .toBeVisible();
    await expect
      .element(dialog.getByText("A release made from this commit waits on this run’s checks."))
      .toBeVisible();
    await dialog.getByRole("button", { name: "Cancel run" }).click();
    expect(state.sent).toEqual([
      {
        environmentId: "env-1",
        input: {
          projectId: "project-1",
          host: "github.com",
          repository: "owner/app",
          runId: 1,
          attempt: 1,
          control: "cancel",
        },
      },
    ]);
    expect(state.refreshes).toEqual([true]);
    await expect.element(screen.getByText(/GitHub is cancelling the run/)).toBeVisible();
  });

  it("does nothing when the person keeps the run as it is", async () => {
    setup(running, liveJobs);
    await using screen = await show();
    await screen.getByRole("button", { name: "Cancel run" }).click();
    await page.getByRole("button", { name: "Keep it as it is" }).click();
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(state.sent).toEqual([]);
  });

  it("names the failed jobs a rerun starts again, and says no release waits on a branch", async () => {
    setup(run({ status: "failed", branch: "fix/login", event: "pull_request" }), [
      job({ id: 1, name: "Test (1)", status: "failed" }),
      job({ id: 2, name: "Lint", status: "passed" }),
    ]);
    await using screen = await show();
    await expect.element(screen.getByRole("button", { name: "Rerun all jobs" })).toBeVisible();
    await screen.getByRole("button", { name: "Rerun failed jobs" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(
        dialog.getByText(
          /1 failed or cancelled job of CI · fix\/login runs again as attempt 2: Test \(1\)/,
        ),
      )
      .toBeVisible();
    await expect.element(dialog.getByText("No release waits on this run.")).toBeVisible();
    await expect.element(dialog.getByTestId("actions-release-warning")).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Rerun failed jobs" }).click();
    expect(state.sent).toMatchObject([{ input: { control: "rerun-failed" } }]);
  });

  it("warns that a release run can upload files again, and waits for the person to agree", async () => {
    setup(run({ title: "Release 1.2.0", event: "workflow_dispatch", status: "failed" }), [
      job({ id: 1, name: "Build macOS", status: "failed" }),
    ]);
    await using screen = await show();
    await screen.getByRole("button", { name: "Rerun all jobs" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByTestId("actions-release-warning")).toBeVisible();
    await expect.element(dialog.getByText(/upload new files to the release/)).toBeVisible();
    const confirm = dialog.getByRole("button", { name: "Rerun all jobs" });
    await expect.element(confirm).toBeDisabled();
    await dialog.getByRole("checkbox").click();
    await expect.element(confirm).toBeEnabled();
    await confirm.click();
    expect(state.sent).toMatchObject([{ input: { control: "rerun" } }]);
  });

  it("says a release waits when cancelling a release run, without the rerun warning", async () => {
    setup(
      run({
        event: "workflow_dispatch",
        status: "running",
        completedAt: null,
        startedAt: at(-60),
        createdAt: at(-60),
      }),
      liveJobs,
    );
    await using screen = await show();
    await screen.getByRole("button", { name: "Cancel run" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText(/A release waits on this run/)).toBeVisible();
    await expect.element(dialog.getByTestId("actions-release-warning")).not.toBeInTheDocument();
  });

  it("shows no button without write access, on an older server, or until access is known", async () => {
    for (const [canControlRuns, capable] of [
      [false, true],
      [null, true],
      [true, false],
    ] as const) {
      setup(running, liveJobs);
      state.canControlRuns = canControlRuns;
      state.capable = capable;
      await using screen = await show();
      await expect.element(screen.getByRole("heading", { name: "Checks on main" })).toBeVisible();
      await expect.element(screen.getByTestId("actions-run-controls")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Cancel run|Rerun/ }).elements()).toHaveLength(0);
      if (!capable) expect(state.accessAsked).toEqual([]);
    }
  });

  it("keeps a cancelled run Cancelled, with none of its jobs shown as failed", async () => {
    setup(run({ title: "Stopped", status: "cancelled" }), [
      job({ id: 1, name: "Result", status: "failed" }),
      job({ id: 2, name: "Test", status: "cancelled" }),
      job({ id: 3, name: "Lint", status: "passed" }),
    ]);
    await using screen = await show();
    await expect.element(screen.getByText(/^Cancelled · owner\/app/)).toBeVisible();
    await expect.element(screen.getByText("What failed")).not.toBeInTheDocument();
    await expect.element(screen.getByText(/2 cancelled/)).toBeVisible();
    await expect.element(screen.getByText(/\d+ failed/)).not.toBeInTheDocument();
    // Its failed and cancelled jobs can run again.
    await expect.element(screen.getByRole("button", { name: "Rerun failed jobs" })).toBeVisible();
  });

  it("shows GitHub's refusal and leaves the run as it was", async () => {
    setup(running, liveJobs);
    state.reply = {
      _tag: "Failure",
      cause: Cause.fail(new Error("This run has already ended. Nothing was changed.")),
    };
    await using screen = await show();
    await screen.getByRole("button", { name: "Cancel run" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel run" }).click();
    await expect.element(screen.getByText(/Nothing was changed/)).toBeVisible();
    expect(state.refreshes).toEqual([]);
  });
});
