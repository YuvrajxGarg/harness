import "~/index.css";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type AgentGuardSnapshot,
  EnvironmentId,
  type HostControlStatus,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../../test/render";

const state = vi.hoisted(() => ({
  status: null as unknown,
  guards: null as unknown,
  threads: [] as ReadonlyArray<unknown>,
  phase: "connected",
  mayOperate: true,
  calls: [] as Array<readonly [string, unknown]>,
  preview: true,
}));

vi.mock("../../../state/hostControl", () => ({
  hostControlLive: () => "status",
  agentGuardsLive: () => "guards",
  agentsPause: "pause",
  agentsResume: "resume",
  hostStayAwake: "stayAwake",
  hostSleepNow: "sleepNow",
  hostSetKeepAwake: "setKeepAwake",
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (key: string | null) => ({
    data: key === "status" ? state.status : key === "guards" ? state.guards : null,
  }),
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (value: { input: unknown }) => {
    state.calls.push([command, value.input]);
    return Promise.resolve(AsyncResult.success({ accepted: true }));
  },
}));
vi.mock("../../../state/session", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEnvironmentScope: () => state.mayOperate,
}));
vi.mock("../../../state/environments", () => ({
  useEnvironment: () => ({ label: "Studio MacBook", connection: { phase: state.phase } }),
  usePrimaryEnvironment: () => ({ label: "Studio MacBook" }),
}));
vi.mock("../../../state/workEnvironment", () => ({ useWorkEnvironmentId: () => "env" }));
vi.mock("../../../state/entities", () => ({
  useProjects: () => [{ environmentId: "env", id: "shop", title: "Shop app" }],
  useServerConfigs: () =>
    new Map([["env", { environment: { capabilities: { lidClosedPreview: state.preview } } }]]),
  useVisibleThreadShells: () => state.threads,
}));
vi.mock("../useAgentWorkspace", () => ({ useVznAgents: () => ({ agents: [] }) }));
vi.mock("../SpaceParts", () => ({
  useSpaceEntries: () => [],
  useSpaceActions: () => ({ open: () => {} }),
}));
vi.mock("../../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./PhoneRequestCard", () => ({ PhoneRequestCard: () => null }));
vi.mock("./phonePush", () => ({
  webPushSupport: () => "unsupported",
  currentPushSubscription: () => Promise.resolve(null),
}));

import { PhoneHome } from "./PhoneHome";

const thread = (id: string, title: string, running: boolean) =>
  ({
    environmentId: EnvironmentId.make("env"),
    projectId: ProjectId.make("shop"),
    id: ThreadId.make(id),
    title,
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    source: { tags: [] },
    runtime: running ? { status: "running" } : null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    createdAt: "2026-12-04T09:00:00.000Z",
    updatedAt: "2026-12-04T10:00:00.000Z",
    deletedAt: null,
  }) as unknown as EnvironmentThreadShell;

const status: HostControlStatus = {
  inputs: {
    batteryPercent: 82,
    onBattery: "false",
    lidClosed: "false",
    thermalState: "nominal",
    online: "true",
  },
  keepAwakeEnabled: true,
  holdsWhileAgentsWork: true,
  stayAwakeUntil: null,
  stayAwakeBlockedBy: null,
  canSleepNow: true,
  sleepFailed: false,
};

const guards = {
  activeGuards: [],
  pausedAllReasons: [],
  pausedThreads: [{ threadId: "paused", reason: "manual" }],
  events: [],
} as unknown as AgentGuardSnapshot;

const setup = async () => {
  await page.viewport(390, 844);
  state.status = status;
  state.guards = guards;
  state.threads = [
    thread("running", "Fix the sign-in retry", true),
    thread("paused", "Write the release notes", false),
  ];
  state.phase = "connected";
  state.mayOperate = true;
  state.calls = [];
  state.preview = true;
};

const home = () => <PhoneHome onNewChat={() => {}} />;

it("shows the computer and pauses or resumes one agent or all of them", async () => {
  await setup();
  await using screen = await render(home());
  const computer = screen.getByRole("region", { name: "This computer" });
  await expect.element(computer.getByText("82%")).toBeVisible();
  await expect.element(computer.getByText("Stays awake while agents work")).toBeVisible();

  await screen.getByRole("button", { name: "Pause Fix the sign-in retry" }).click();
  await expect.element(screen.getByText("Paused by you")).toBeVisible();
  await screen.getByRole("button", { name: "Resume Write the release notes" }).click();
  await computer.getByRole("button", { name: "Pause all" }).click();
  expect(state.calls).toEqual([
    ["pause", { threadId: "running" }],
    ["resume", { threadId: "paused" }],
    ["pause", {}],
  ]);
});

it("keeps the computer awake for a listed or typed time", async () => {
  await setup();
  await using screen = await render(home());
  await screen.getByRole("button", { name: "Stay awake" }).click();
  await page.getByRole("button", { name: "For 2 hours" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Stay awake" }).click();
  const field = page.getByRole("textbox", { name: "Minutes to stay awake, up to 480" });
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Stay awake" });
  await field.fill("481");
  await expect.element(confirm).toBeDisabled();
  await field.fill("45");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(state.calls).toEqual([
    ["stayAwake", { minutes: 120 }],
    ["stayAwake", { minutes: 45 }],
  ]);
});

it("asks before sleeping and says the phone cannot wake the computer", async () => {
  await setup();
  await using screen = await render(home());
  await screen.getByRole("button", { name: "Sleep now" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText(/Your phone can’t wake it/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(state.calls).toEqual([]);
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Sleep now" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sleep now" }).click();
  await expect.element(screen.getByText("Going to sleep. Your phone can’t wake it.")).toBeVisible();
  expect(state.calls).toEqual([["sleepNow", {}]]);
});

it("offers no lid or battery setting, and nothing at all to a look-only phone", async () => {
  await setup();
  state.mayOperate = false;
  await using screen = await render(home());
  await expect.element(screen.getByText("This phone is only allowed to look.")).toBeVisible();
  for (const name of ["Pause all", "Stay awake", "Sleep now", "Pause Fix the sign-in retry"]) {
    await expect.element(screen.getByRole("button", { name })).toBeDisabled();
  }
  expect(screen.getByRole("switch").query()).toBeNull();
});

it("shows no computer card for a server that does not report it", async () => {
  await setup();
  state.status = null;
  state.guards = null;
  await using screen = await render(home());
  await expect.element(screen.getByText("Fix the sign-in retry")).toBeVisible();
  expect(screen.getByRole("region", { name: "This computer" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: /^Pause/ }).query()).toBeNull();
});

it("asks for and shows nothing while the lid-closed preview is off", async () => {
  await setup();
  // The data is there to show, but the server has not switched the preview on.
  state.preview = false;
  await using screen = await render(home());
  await expect.element(screen.getByText("Fix the sign-in retry")).toBeVisible();
  expect(screen.getByRole("region", { name: "This computer" }).query()).toBeNull();
  expect(
    screen.getByRole("button", { name: /^(Pause|Resume|Stay awake|Sleep)/ }).query(),
  ).toBeNull();
  expect(screen.getByText("Paused by you").query()).toBeNull();
});
