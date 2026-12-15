import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  type AgentGuardSnapshot,
  type DesktopMenuBarAction,
  type DesktopMenuBarEvent,
  EnvironmentId,
  type HostControlStatus,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { approvalRevision } from "@t3tools/shared/approvalRevision";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../../test/render";

const state = vi.hoisted(() => ({
  status: null as unknown,
  guards: null as unknown,
  threads: [] as ReadonlyArray<unknown>,
  pending: null as unknown,
  calls: [] as Array<readonly [string, unknown]>,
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
  useEnvironmentScope: () => true,
}));
vi.mock("../../../state/environments", () => ({
  useEnvironment: () => ({ label: "Studio MacBook", connection: { phase: "connected" } }),
}));
vi.mock("../../../state/primaryEnvironment", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await importOriginal<object>()),
    localEnvironmentIdAtom: Atom.make("env"),
  };
});
vi.mock("../../../state/entities", () => ({
  useProjects: () => [
    { environmentId: "env", id: "shop", title: "Shop app", workspaceRoot: "/Users/me/Code/shop" },
  ],
  useServerConfigs: () =>
    new Map([["env", { environment: { capabilities: { lidClosedPreview: true } } }]]),
  useVisibleThreadShells: () => state.threads,
}));
vi.mock("../useAgentWorkspace", () => ({ useVznAgents: () => ({ agents: [] }) }));
vi.mock("../../../state/threads", async () => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    environmentThreadDetails: { pendingRequestsAtom: () => state.pending },
    threadEnvironment: { respondToApproval: "respond" },
    useEnvironmentThread: () => {
      useAtomValue(state.pending as Atom.Atom<unknown>);
      return {
        status: "live",
        data: Option.some({
          runtimeRequests: [{ id: "one", status: "pending", kind: "command" }],
        }),
      };
    },
  };
});

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { MenuBarCoordinator } from "./MenuBarCoordinator";
import { MenuBarPanel } from "./MenuBarPanel";
import type { MenuBarState } from "./menuBarState";

const pendingAtom = Atom.make<PendingThreadRequests | null>(null).pipe(Atom.keepAlive);

const approval = (id: string, detail: string) => ({
  requestId: RuntimeRequestId.make(id),
  requestKind: "command" as const,
  createdAt: "2026-12-03T23:40:00.000Z",
  detail,
  detailIsComplete: true as const,
  responseCapability: "live" as const,
});

const showRequest = (request: ReturnType<typeof approval> | null) =>
  act(() => {
    appAtomRegistry.set(pendingAtom, {
      approvals: request === null ? [] : [request],
      userInputs: [],
    });
  });

const thread = (id: string, title: string, options: { running?: boolean; asking?: boolean }) =>
  ({
    environmentId: EnvironmentId.make("env"),
    projectId: ProjectId.make("shop"),
    id: ThreadId.make(id),
    title,
    worktreePath: null,
    archivedAt: null,
    deletedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    source: { tags: [] },
    runtime: options.running ? { status: "running" } : null,
    hasPendingApprovals: options.asking === true,
    hasPendingUserInput: false,
    createdAt: "2026-12-04T09:00:00.000Z",
    updatedAt: "2026-12-04T10:00:00.000Z",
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

/** Stands in for the desktop shell: carries state to the popover and its buttons back. */
function makeShell() {
  let latest: MenuBarState | null = null;
  let published = 0;
  const drawers = new Set<() => void>();
  let listener: (event: DesktopMenuBarEvent) => void = () => {};
  return {
    bridge: {
      publish: (next: unknown) => {
        latest = next as MenuBarState;
        published += 1;
        for (const draw of drawers) draw();
      },
      onEvent: (next: (event: DesktopMenuBarEvent) => void) => {
        listener = next;
        return () => {};
      },
    },
    published: () => published,
    send: (event: DesktopMenuBarEvent) => act(() => listener(event)),
    Popover() {
      const shown = useSyncExternalStore(
        (draw) => {
          drawers.add(draw);
          return () => drawers.delete(draw);
        },
        () => latest,
      );
      return (
        <MenuBarPanel
          state={shown}
          act={(action: DesktopMenuBarAction) => listener({ type: "action", action })}
        />
      );
    },
  };
}

const setup = async () => {
  await page.viewport(340, 900);
  state.status = status;
  state.guards = {
    activeGuards: [],
    pausedAllReasons: [],
    pausedThreads: [{ threadId: "paused", reason: "manual" }],
    events: [],
  } as unknown as AgentGuardSnapshot;
  state.threads = [
    thread("asking", "Fix the sign-in retry", { running: true, asking: true }),
    thread("running", "Compare backup options", { running: true }),
    thread("paused", "Write the release notes", {}),
  ];
  state.pending = pendingAtom;
  state.calls = [];
  await showRequest(approval("one", "pnpm db:update --env test"));
  const shell = makeShell();
  Object.assign(window, { desktopBridge: { menuBar: shell.bridge } });
  return shell;
};

const popover = (shell: ReturnType<typeof makeShell>) => (
  <RegistryContext value={appAtomRegistry}>
    <MenuBarCoordinator />
    <shell.Popover />
  </RegistryContext>
);

it("works nothing out until the popover opens", async () => {
  const shell = await setup();
  await using screen = await render(popover(shell));
  await expect.element(screen.getByRole("button", { name: "Open VZN" })).toBeVisible();
  expect(shell.published()).toBe(0);

  await shell.send({ type: "visibility", visible: true });
  await expect.element(screen.getByText("1 waiting on you · 1 working")).toBeVisible();
  await expect.element(screen.getByText("Closing the lid still sleeps this Mac.")).toBeVisible();
});

it("shows the whole command and answers only what it showed", async () => {
  const shell = await setup();
  await using screen = await render(popover(shell));
  await shell.send({ type: "visibility", visible: true });
  await expect.element(screen.getByText("pnpm db:update --env test")).toBeVisible();

  // A press that names another request, or an older wording, does nothing.
  await shell.send({
    type: "action",
    action: { type: "answer", key: "env:asking:one:older", decision: "accept" },
  });
  expect(state.calls).toEqual([]);

  const approve = screen.getByRole("button", { name: "Approve once" });
  await expect.element(approve).toBeEnabled();
  await approve.click();
  await expect.element(screen.getByText("You approved this once.")).toBeVisible();
  expect(state.calls).toEqual([
    [
      "respond",
      {
        threadId: "asking",
        requestId: "one",
        decision: "accept",
        shownRevision: approvalRevision(approval("one", "pnpm db:update --env test")),
      },
    ],
  ]);
});

it("does not approve a request that changed after it was shown", async () => {
  const shell = await setup();
  await using screen = await render(popover(shell));
  await shell.send({ type: "visibility", visible: true });
  await expect.element(screen.getByText("pnpm db:update --env test")).toBeVisible();

  await showRequest(approval("one", "pnpm db:update --env live"));
  await expect
    .element(screen.getByText("This request changed after you saw it. Nothing was approved."))
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Approve once" }).query()).toBeNull();
  await screen.getByRole("button", { name: "Show the next request" }).click();
  await expect.element(screen.getByText("pnpm db:update --env live")).toBeVisible();
  expect(state.calls).toEqual([]);
});

it("shows a waiting approval ahead of a question", async () => {
  const shell = await setup();
  state.threads = [
    { ...thread("question", "Pick a name", {}), hasPendingUserInput: true },
    thread("asking", "Fix the sign-in retry", { asking: true }),
  ];
  await using screen = await render(popover(shell));
  await shell.send({ type: "visibility", visible: true });
  await expect.element(screen.getByText("pnpm db:update --env test")).toBeVisible();
});

it("pauses, resumes, keeps awake, sleeps and flips the master switch", async () => {
  const shell = await setup();
  await using screen = await render(popover(shell));
  await shell.send({ type: "visibility", visible: true });

  await screen.getByRole("button", { name: "Pause Compare backup options" }).click();
  await screen.getByRole("button", { name: "Resume Write the release notes" }).click();
  await screen.getByRole("button", { name: "Pause all" }).click();
  await screen.getByRole("combobox").selectOptions("For 2 hours");
  await screen.getByRole("button", { name: "Sleep now…" }).click();
  await expect
    .element(screen.getByText(/Agents pause now, so a step in progress is cut short/))
    .toBeVisible();
  expect(state.calls.some(([command]) => command === "sleepNow")).toBe(false);
  await screen.getByRole("button", { name: "Sleep now", exact: true }).click();
  await screen.getByRole("switch").click();

  expect(state.calls).toEqual([
    ["pause", { threadId: "running" }],
    ["resume", { threadId: "paused" }],
    ["pause", {}],
    ["stayAwake", { minutes: 120 }],
    ["sleepNow", {}],
    ["setKeepAwake", { enabled: false }],
  ]);
});
