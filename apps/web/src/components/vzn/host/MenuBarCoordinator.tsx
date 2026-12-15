import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type DesktopBridge,
  type DesktopMenuBarAction,
  isListedThreadLineage,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useGT, useLocale } from "gt-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { useProjects, useVisibleThreadShells } from "../../../state/entities";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { agentForThread, leadAgent, taskTitle, type VznAgent } from "../agents";
import { type CardSlot, nextCardOrder } from "../phone/cardOrder";
import { useShownRequest } from "../phone/useShownRequest";
import { useVznAgents } from "../useAgentWorkspace";
import type { MenuBarApproval, MenuBarFace, MenuBarRow, MenuBarState } from "./menuBarState";
import { type HostControls, useHostControls } from "./useHostControls";

type MenuBarBridge = NonNullable<DesktopBridge["menuBar"]>;
type Handler = RefObject<(action: DesktopMenuBarAction) => void>;

/**
 * Feeds the Mac menu bar popover from this window's connection and does what its buttons ask.
 * Nothing is worked out until the popover opens or the desktop app's on-screen approval card
 * asks for it.
 */
export function MenuBarCoordinator() {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.menuBar;
  return bridge ? <MenuBarListener bridge={bridge} /> : null;
}

function MenuBarListener({ bridge }: { readonly bridge: MenuBarBridge }) {
  const [visible, setVisible] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const handlerRef = useRef<(action: DesktopMenuBarAction) => void>(() => {});
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the desktop shell's popover events
  useEffect(
    () =>
      bridge.onEvent((event) => {
        if (event.type === "visibility") setVisible(event.visible);
        else if (event.type === "overlay") setOverlayVisible(event.visible);
        else handlerRef.current(event.action);
      }),
    [bridge],
  );
  return visible || overlayVisible ? (
    <MenuBarSource bridge={bridge} handlerRef={handlerRef} />
  ) : null;
}

const face = (agent: VznAgent | undefined): MenuBarFace | null =>
  agent === undefined
    ? null
    : {
        name: agent.name,
        hex: agent.hex,
        faceId: agent.faceId,
        shapeId: agent.shapeId,
        accessoryId: agent.accessoryId,
        faceShape: agent.faceShape,
        ...(agent.portraitSpec ? { portraitSpec: agent.portraitSpec } : {}),
      };

const cardKey = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

const trayThread = (thread: EnvironmentThreadShell) => ({
  environmentId: thread.environmentId,
  threadId: thread.id,
  title: thread.title.slice(0, 200),
});

function MenuBarSource({
  bridge,
  handlerRef,
}: {
  readonly bridge: MenuBarBridge;
  readonly handlerRef: Handler;
}) {
  const locale = useLocale();
  // The popover is about this computer, whatever Remote mode works on.
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const controls = useHostControls(environmentId);
  const projects = useProjects();
  const allThreads = useVisibleThreadShells();
  const { agents } = useVznAgents();

  const threads = allThreads.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      isListedThreadLineage(thread.lineage),
  );
  const needsYou = threads.filter(
    (thread) => thread.hasPendingApprovals || thread.hasPendingUserInput,
  );
  const [order, setOrder] = useState<ReadonlyArray<CardSlot>>([]);
  const nextOrder = nextCardOrder(
    order,
    needsYou.map((thread) => ({ key: cardKey(thread), approval: thread.hasPendingApprovals })),
  );
  if (nextOrder !== order) setOrder(nextOrder);
  // One at a time: an approval before a question, and never a slot whose chat is gone.
  const slotted = nextOrder.flatMap((slot) => {
    const thread = threads.find((entry) => cardKey(entry) === slot.key);
    return thread ? [{ held: slot.held, thread }] : [];
  });
  const shown = (slotted.find((entry) => entry.held) ?? slotted[0])?.thread;

  const working = threads.filter(
    (thread) => threadRuntimeIsActive(thread.runtime) && !needsYou.includes(thread),
  );
  const pausedById = new Map(
    (controls.guards?.pausedThreads ?? []).map((paused) => [paused.threadId, paused]),
  );
  const paused = threads.filter(
    (thread) =>
      pausedById.has(thread.id) && !needsYou.includes(thread) && !working.includes(thread),
  );
  const row = (thread: EnvironmentThreadShell, state: MenuBarRow["state"]): MenuBarRow => {
    const agent = agentForThread(thread, agents);
    return {
      thread: trayThread(thread),
      agent: face(agent),
      name: agent?.label ?? null,
      task: taskTitle(thread),
      state,
      pauseReason: pausedById.get(thread.id)?.reason ?? null,
    };
  };

  const status = controls.status;
  const base: Omit<MenuBarState, "approval"> = {
    locale,
    connected: controls.connected,
    mayOperate: controls.mayOperate,
    canAct: controls.canAct,
    host:
      status === null
        ? null
        : {
            ...status,
            stayAwakeUntil:
              status.stayAwakeUntil === null ? null : DateTime.toEpochMillis(status.stayAwakeUntil),
          },
    lead: face(leadAgent(agents)),
    needsYou: needsYou.length,
    working: working.length,
    rows: [
      ...needsYou.map((thread) => row(thread, "needs-you")),
      ...working.map((thread) => row(thread, "working")),
      ...paused.map((thread) => row(thread, "paused")),
    ],
    resumeAll:
      (controls.guards?.pausedAllReasons.length ?? 0) > 0 ||
      (paused.length > 0 && working.length === 0),
    error: controls.error,
  };

  if (shown === undefined) {
    return (
      <Publish
        bridge={bridge}
        handlerRef={handlerRef}
        controls={controls}
        state={{ ...base, approval: null }}
      />
    );
  }
  const agent = agentForThread(shown, agents);
  const project = projects.find(
    (entry) => entry.environmentId === shown.environmentId && entry.id === shown.projectId,
  );
  return (
    <PublishWithApproval
      key={cardKey(shown)}
      bridge={bridge}
      handlerRef={handlerRef}
      controls={controls}
      base={base}
      thread={shown}
      agent={agent}
      project={project?.title ?? null}
      folder={shown.worktreePath ?? project?.workspaceRoot ?? null}
      onDone={() => setOrder((slots) => slots.filter((slot) => slot.key !== cardKey(shown)))}
    />
  );
}

function PublishWithApproval({
  bridge,
  handlerRef,
  controls,
  base,
  thread,
  agent,
  project,
  folder,
  onDone,
}: {
  readonly bridge: MenuBarBridge;
  readonly handlerRef: Handler;
  readonly controls: HostControls;
  readonly base: Omit<MenuBarState, "approval">;
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
  readonly project: string | null;
  readonly folder: string | null;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const request = useShownRequest(thread);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ readonly key: string; readonly text: string } | null>(
    null,
  );
  const { current, currentRevision } = request;
  const key = `${cardKey(thread)}:${current?.requestId ?? ""}:${currentRevision ?? ""}`;

  const approval: MenuBarApproval = {
    key,
    thread: trayThread(thread),
    agent: face(agent),
    agentName: agent?.label ?? null,
    task: taskTitle(thread),
    project,
    folder,
    request: current ?? null,
    question: thread.hasPendingUserInput,
    outcome: request.outcome,
    hasNext: request.hasNext,
    confirming: request.confirming,
    sending,
    error: failure?.key === key ? failure.text : null,
  };

  const answer = async (decision: "accept" | "decline") => {
    if (current === undefined || currentRevision === null) return;
    setSending(true);
    setFailure(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        requestId: current.requestId,
        decision,
        shownRevision: currentRevision,
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      request.answered(decision);
      return;
    }
    const error = squashAtomCommandFailure(result);
    setFailure({
      key,
      text:
        error instanceof Error && error.message !== ""
          ? error.message
          : gt("VZN could not confirm your answer. Check the chat before you answer again."),
    });
  };

  return (
    <Publish
      bridge={bridge}
      handlerRef={handlerRef}
      controls={controls}
      state={{ ...base, approval }}
      onApproval={(action) => {
        if (action.type === "next-approval") {
          if (!request.advance()) onDone();
          return;
        }
        // An answer counts only for the request and wording the popover is still showing.
        if (action.key === key && request.outcome === null && !sending) {
          void answer(action.decision);
        }
      }}
    />
  );
}

function Publish({
  bridge,
  handlerRef,
  controls,
  state,
  onApproval,
}: {
  readonly bridge: MenuBarBridge;
  readonly handlerRef: Handler;
  readonly controls: HostControls;
  readonly state: MenuBarState;
  readonly onApproval?: (
    action: Extract<DesktopMenuBarAction, { type: "answer" | "next-approval" }>,
  ) => void;
}) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest actions to the popover event listener
  useEffect(() => {
    handlerRef.current = (action) => {
      switch (action.type) {
        case "pause":
        case "resume":
          void controls[action.type](
            action.threadId === undefined ? undefined : ThreadId.make(action.threadId),
          );
          return;
        case "stay-awake":
          void controls.stayAwake(action.minutes);
          return;
        case "sleep-now":
          void controls.sleepNow();
          return;
        case "keep-awake":
          void controls.setKeepAwake(action.enabled);
          return;
        case "answer":
        case "next-approval":
          onApproval?.(action);
          return;
        // The shell opens and closes windows itself.
        case "open":
        case "close":
          return;
      }
    };
    return () => {
      handlerRef.current = () => {};
    };
  });

  const serialized = JSON.stringify(state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the popover what to draw over IPC when it changes
  useEffect(() => {
    bridge.publish(JSON.parse(serialized));
  }, [bridge, serialized]);
  return null;
}
