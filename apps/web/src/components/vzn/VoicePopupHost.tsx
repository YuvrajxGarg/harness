// oxlint-disable t3code/no-untranslated-copy -- the popup window draws outside the app's i18n runtime; copy is short status text
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { routeEnvironmentVoiceCommand } from "@t3tools/client-runtime/voice-input";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  CLAUDE_FAMILY_MODELS,
  ProviderInstanceId,
  type DesktopVoicePopupEvent,
  type DesktopVoicePopupState,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useEffect, useRef, useState } from "react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useStableCallback } from "../../hooks/useStableCallback";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { resolveVoiceGlowStyle } from "../../speech/voiceGlowStyles";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { readVoiceSpectrum, voiceSpectrumBinCount } from "../../speech/voiceSpectrum";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import type { VznAgent } from "./agents";
import { useSpaceProjectKeys } from "./SpaceParts";
import { isSpaceThread, listSpaces, spaceOrchestratorKeys } from "./spaces";
import { openProjectChat, useAgentWorkspace } from "./useAgentWorkspace";
import {
  resolveVoiceRoute,
  type VoiceRoute,
  type VoiceRouteCatalog,
  type VoiceTarget,
} from "./voiceRoute";

const OWNER_KEY = "vzn-voice-popup";
const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");
const AURORA = ["#22d3ee", "#a78bfa", "#fb923c", "#f472b6"];
const COLUMNS = 32;
const MENU_PER_KIND = 3;
/** Past this, send with the words-only route rather than keep the popup waiting. */
const AI_ROUTE_TIMEOUT_MS = 20_000;
const AI_ROUTE_MAX_CHATS = 150;

type Phase = DesktopVoicePopupState["phase"];
type MenuItem =
  | { readonly kind: "target"; readonly target: VoiceTarget; readonly detail: string }
  | { readonly kind: "agent"; readonly agent: VznAgent };

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;
const projectKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
  `${project.environmentId}:${project.id}`;

const targetLabel = (target: VoiceTarget) =>
  target.kind === "new-chat" ? "New chat" : target.name;

/**
 * Drives the voice popup that a system-wide shortcut opens on desktop. The popup window only
 * draws; this renderer records, works out where the prompt goes, and sends it.
 */
export function VoicePopupHost() {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.voicePopup;
  const environmentId = usePrimaryEnvironmentId();
  if (!bridge || !environmentId) return null;
  return <VoicePopupController bridge={bridge} environmentId={environmentId} />;
}

function VoicePopupController({
  bridge,
  environmentId,
}: {
  readonly bridge: NonNullable<NonNullable<typeof window.desktopBridge>["voicePopup"]>;
  readonly environmentId: NonNullable<ReturnType<typeof usePrimaryEnvironmentId>>;
}) {
  const navigate = useNavigate();
  const workspace = useAgentWorkspace();
  const { agents, allThreads, projects, startTask } = workspace;
  const scratch = useScratchProject();
  const clientSettings = useClientSettings();
  const defaultModel = useEnvironmentSettings(environmentId, (s) => s.defaultModelSelection);
  const defaultRuntimeMode = useEnvironmentSettings(environmentId, (s) => s.defaultRuntimeMode);
  const createThread = useOrchestrationCommand(threadEnvironment.create);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));

  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("preparing");
  const [typed, setTyped] = useState<string | null>(null);
  const [targetOverride, setTargetOverride] = useState<VoiceTarget | null>(null);
  const [agentOverride, setAgentOverride] = useState<VznAgent | null>(null);
  const [menu, setMenu] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<(() => void) | null>(null);
  const draft = useRef("");
  const pendingStart = useRef(false);
  const session = useRef(0);
  const [draftText, setDraftText] = useState("");

  const speech = useEnvironmentSpeechInput({
    environmentId,
    ownerKey: OWNER_KEY,
    disabled: !open,
    offerSetup: false,
    label: "Voice popup",
    readDraft: () => ({
      text: draft.current,
      selection: { start: draft.current.length, end: draft.current.length },
    }),
    commitDraft: (text) => {
      draft.current = text;
      setDraftText(text);
    },
  });

  // Catalog of every place a prompt can be sent, by the names the person says.
  const orchestrators = spaceOrchestratorKeys(allThreads);
  const spaceProjects = useSpaceProjectKeys();
  const spaces = listSpaces(allThreads, spaceProjects);
  const projectTitle = new Map(projects.map((project) => [projectKey(project), project.title]));
  const chats = allThreads
    .filter(
      (thread) =>
        thread.archivedAt === null &&
        thread.lineage.sideChat !== true &&
        !isSpaceThread(thread, orchestrators, spaceProjects),
    )
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 300);
  const catalog: VoiceRouteCatalog = {
    spaces: spaces.map(({ orchestrator }) => ({
      key: threadKey(orchestrator),
      name:
        projectTitle.get(`${orchestrator.environmentId}:${orchestrator.projectId}`) ??
        orchestrator.title,
    })),
    projects: projects.map((project) => ({ key: projectKey(project), name: project.title })),
    chats: chats.map((thread) => ({ key: threadKey(thread), name: thread.title })),
    agents: agents.map((agent) => ({ name: agent.name, label: agent.label })),
  };

  const words = [draftText, typed === null ? speech.preview?.committed : null]
    .filter(Boolean)
    .join(" ");
  const fullText = typed ?? [words, speech.preview?.tentative].filter(Boolean).join(" ");
  const detected = resolveVoiceRoute(fullText, catalog);
  const route: VoiceRoute = {
    target: targetOverride ?? detected.target,
    agent: agentOverride ?? detected.agent,
    prompt: targetOverride || agentOverride ? fullText.trim() : detected.prompt,
  };
  const routeAgent = route.agent
    ? agents.find((agent) => agent.name === route.agent?.name)
    : undefined;

  const menuItems: MenuItem[] = [
    { kind: "target", target: { kind: "new-chat" }, detail: "no project" },
    ...catalog.spaces.slice(0, MENU_PER_KIND).map((space) => ({
      kind: "target" as const,
      target: { kind: "space" as const, ...space },
      detail: "Space",
    })),
    ...catalog.projects.slice(0, MENU_PER_KIND).map((project) => ({
      kind: "target" as const,
      target: { kind: "project" as const, ...project },
      detail: "Project",
    })),
    ...catalog.chats.slice(0, MENU_PER_KIND).map((chat) => ({
      kind: "target" as const,
      target: { kind: "chat" as const, ...chat },
      detail: "Chat",
    })),
    ...agents.map((agent) => ({ kind: "agent" as const, agent })),
  ];

  const recording = speech.state.phase === "recording";
  const speechBusy =
    speech.state.phase === "transcribing" || speech.state.phase === "post-processing";
  const shownPhase: Phase =
    phase === "sending" || phase === "sent" || phase === "error"
      ? phase
      : speech.state.phase === "preparing"
        ? "preparing"
        : recording
          ? "listening"
          : speechBusy
            ? "transcribing"
            : "ready";
  const glow = resolveVoiceGlowStyle(clientSettings.voiceGlow).colors;

  const state: DesktopVoicePopupState = {
    visible: open,
    phase: shownPhase,
    committed: typed ?? words,
    tentative: typed === null ? (speech.preview?.tentative ?? "") : "",
    startedAt: recording ? (speech.recordingStartedAt ?? null) : null,
    destination: { kind: route.target.kind, label: targetLabel(route.target) },
    agent: routeAgent ? { label: routeAgent.label, color: routeAgent.hex } : null,
    menu: {
      open: menu.open,
      index: menu.index,
      items: menuItems.map((item) =>
        item.kind === "agent"
          ? { kind: "agent", label: item.agent.label, detail: "Agent" }
          : { kind: item.target.kind, label: targetLabel(item.target), detail: item.detail },
      ),
    },
    message: message ?? (speech.state.error && shownPhase !== "sent" ? speech.state.error : null),
    glowColors: Array.isArray(glow) ? glow : AURORA,
  };

  const stateJson = JSON.stringify(state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the popup's state into its separate Electron window
  useEffect(() => {
    bridge.update(JSON.parse(stateJson) as DesktopVoicePopupState);
  }, [bridge, stateJson]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- streams microphone levels to the popup window's glow while recording
  useEffect(() => {
    if (!open || !recording) return;
    const bins = new Uint8Array(new ArrayBuffer(Math.max(1, voiceSpectrumBinCount())));
    const sensitivity = resolveVoiceGlowStyle(clientSettings.voiceGlow).sensitivity;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 33) return;
      last = now;
      if (!readVoiceSpectrum(bins)) return;
      // Speech sits in the lower part of the spectrum; spread it over the pill's columns.
      const usable = Math.max(COLUMNS, Math.floor(bins.length * 0.55));
      const levels: number[] = [];
      for (let column = 0; column < COLUMNS; column += 1) {
        const from = Math.floor((column / COLUMNS) * usable);
        const to = Math.max(from + 1, Math.floor(((column + 1) / COLUMNS) * usable));
        let peak = 0;
        for (let bin = from; bin < to; bin += 1) peak = Math.max(peak, bins[bin] ?? 0);
        levels.push(Math.min(1, (peak / 255) * sensitivity * 1.2));
      }
      bridge.levels(levels);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bridge, open, recording, clientSettings.voiceGlow]);

  const close = useStableCallback(() => {
    speech.cancel();
    setOpen(false);
  });

  const reset = () => {
    draft.current = "";
    setDraftText("");
    setTyped(null);
    setTargetOverride(null);
    setAgentOverride(null);
    setMenu({ open: false, index: 0 });
    setMessage(null);
    setResult(null);
    setPhase("preparing");
  };

  const reveal = () => void window.desktopBridge?.revealWindow().catch(() => undefined);
  const openThread =
    (environment: EnvironmentThreadShell["environmentId"], threadId: string) => () => {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environment, threadId as never)),
      });
      reveal();
    };

  /** A plain chat in a project (the scratch project for "no project"), started with the prompt. */
  const startChat = async (project: EnvironmentProject, prompt: string) => {
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const modelSelection = defaultModel ?? {
      instanceId: CLAUDE_INSTANCE,
      model: CLAUDE_FAMILY_MODELS.opus,
    };
    const created = await createThread({
      environmentId: project.environmentId,
      input: {
        threadId,
        projectId: project.id,
        title: prompt.split("\n")[0]!.slice(0, 80),
        modelSelection,
        runtimeMode: defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        createdAt,
      },
    });
    if (created._tag !== "Success") return null;
    const started = await startTurn({
      environmentId: project.environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", attachments: [], text: prompt },
        modelSelection,
        titleSeed: prompt.slice(0, 80),
        runtimeMode: defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        createdAt,
      },
    });
    return started._tag === "Success" ? threadId : null;
  };

  const sendToExisting = async (thread: EnvironmentThreadShell, text: string) => {
    const started = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: newMessageId(), role: "user", attachments: [], text },
        modelSelection: thread.modelSelection ?? {
          instanceId: CLAUDE_INSTANCE,
          model: defaultModel?.model ?? CLAUDE_FAMILY_MODELS.opus,
        },
        runtimeMode: thread.runtimeMode ?? defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    return started._tag === "Success";
  };

  /** Sends where the route points; resolves to what to say and how to open it, or null. */
  const dispatch = async (
    next: VoiceRoute,
  ): Promise<{ message: string; open: () => void } | null> => {
    const agent = next.agent ? agents.find((a) => a.name === next.agent?.name) : undefined;
    const target = next.target;
    // In an existing chat or Space, "@agent" makes the lead hand the work over.
    const mention = agent ? `@${agent.name} ${next.prompt}` : next.prompt;
    if (target.kind === "space" || target.kind === "chat") {
      const thread = allThreads.find((candidate) => threadKey(candidate) === target.key);
      if (!thread || !(await sendToExisting(thread, mention))) return null;
      const opener =
        target.kind === "space"
          ? () => {
              openProjectChat(navigate, scopeThreadRef(thread.environmentId, thread.id));
              reveal();
            }
          : openThread(thread.environmentId, thread.id);
      return {
        message: agent ? `${agent.label} is on it in ${target.name}` : `Sent to ${target.name}`,
        open: opener,
      };
    }
    const project =
      target.kind === "project"
        ? projects.find((candidate) => projectKey(candidate) === target.key)
        : await scratch.openScratchProject(environmentId);
    if (!project) return null;
    if (agent) {
      const ok = await startTask(agent, next.prompt, project, {
        open: false,
        ...(target.kind === "new-chat" ? { worktree: false } : {}),
      });
      if (!ok) return null;
      return {
        message: `${agent.label} is on it`,
        open: () => {
          void navigate({ to: "/tasks" });
          reveal();
        },
      };
    }
    const threadId = await startChat(project, next.prompt);
    if (!threadId) return null;
    return {
      message: target.kind === "project" ? `New chat in ${target.name}` : "New chat started",
      open: openThread(project.environmentId, threadId),
    };
  };

  /**
   * Asks the cleanup model where the command goes and what to post: it drops the routing words
   * and turns "send a link there" into the link itself. Null when it can't answer in time.
   */
  const routeWithAi = async (text: string): Promise<VoiceRoute | null> => {
    if (!prepared) return null;
    const places = [
      ...catalog.spaces.map((place) => ({
        id: place.key,
        kind: "space" as const,
        name: place.name,
      })),
      ...catalog.projects.map((place) => ({
        id: place.key,
        kind: "project" as const,
        name: place.name,
      })),
      ...catalog.chats
        .slice(0, AI_ROUTE_MAX_CHATS)
        .map((place) => ({ id: place.key, kind: "chat" as const, name: place.name })),
    ].slice(0, 400);
    const fixedPlaceId = targetOverride
      ? targetOverride.kind === "new-chat"
        ? "new-chat"
        : targetOverride.key
      : undefined;
    let timer = 0;
    const timeout = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), AI_ROUTE_TIMEOUT_MS);
    });
    const answer = await Promise.race([
      runEnvironmentSpeech(
        routeEnvironmentVoiceCommand(prepared, {
          text: text.slice(0, 4_000),
          places,
          agents: catalog.agents.slice(0, 50),
          ...(fixedPlaceId ? { fixedPlaceId } : {}),
        }),
      ).catch(() => null),
      timeout,
    ]);
    window.clearTimeout(timer);
    if (!answer) return null;
    const find = (
      kind: "space" | "project" | "chat",
      list: ReadonlyArray<{ key: string; name: string }>,
    ) => {
      const hit = list.find((place) => place.key === answer.placeId);
      return hit ? ({ kind, ...hit } as const) : null;
    };
    const target: VoiceTarget = targetOverride ??
      find("space", catalog.spaces) ??
      find("project", catalog.projects) ??
      find("chat", catalog.chats) ?? { kind: "new-chat" };
    const agent = agentOverride ?? catalog.agents.find((a) => a.name === answer.agent) ?? null;
    return { target, agent, prompt: answer.message.trim() || text };
  };

  const submit = useStableCallback(async () => {
    if (phase === "sending" || phase === "sent") return;
    if (recording || speechBusy) await speech.stop();
    // The final transcript lands in the draft when recording stops.
    const text = (typed ?? draft.current).trim();
    if (!text) return;
    setMenu({ open: false, index: 0 });
    setPhase("sending");
    const detectedNow = resolveVoiceRoute(text, catalog);
    const next: VoiceRoute = (await routeWithAi(text)) ?? {
      target: targetOverride ?? detectedNow.target,
      agent: agentOverride ?? detectedNow.agent,
      prompt: targetOverride || agentOverride ? text : detectedNow.prompt,
    };
    const sent = await dispatch(next).catch(() => null);
    if (!sent) {
      setPhase("error");
      setMessage("Couldn't send that. Open VZN to try again.");
      setResult(() => reveal);
      return;
    }
    setPhase("sent");
    setMessage(sent.message);
    setResult(() => sent.open);
    const sentSession = session.current;
    window.setTimeout(() => {
      if (session.current === sentSession) setOpen(false);
    }, 4000);
  });

  const onEvent = useStableCallback((event: DesktopVoicePopupEvent) => {
    switch (event.type) {
      case "open":
        reset();
        session.current += 1;
        pendingStart.current = true;
        setOpen(true);
        return;
      case "shortcut":
        if (phase === "sent" || phase === "error") close();
        else void submit();
        return;
      case "submit":
        void submit();
        return;
      case "cancel":
        close();
        return;
      case "input":
        // Typing takes over from the microphone; the popup already holds the words so far.
        if (recording || speech.state.phase === "preparing") speech.cancel();
        setTyped(event.text);
        return;
      case "menu":
        setMenu((current) => {
          if (event.move === 0) return { open: !current.open, index: current.index };
          const count = Math.max(1, menuItems.length);
          return current.open
            ? { open: true, index: (current.index + event.move + count) % count }
            : { open: true, index: 0 };
        });
        return;
      case "pick": {
        const item = menuItems[event.index];
        if (item?.kind === "agent") setAgentOverride(item.agent);
        else if (item) {
          setTargetOverride(item.target);
          if (item.target.kind === "new-chat") setAgentOverride(null);
        }
        setMenu({ open: false, index: event.index });
        return;
      }
      case "open-result":
        result?.();
        close();
        return;
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the desktop shell's popup events
  useEffect(() => bridge.onEvent(onEvent), [bridge, onEvent]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- speech input only accepts start once the open popup has enabled it
  useEffect(() => {
    if (!open || !pendingStart.current) return;
    pendingStart.current = false;
    void speech.start();
  }, [open, speech]);

  return null;
}
