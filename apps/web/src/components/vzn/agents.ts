// oxlint-disable t3code/no-untranslated-copy -- agent prompts and starter files are model-facing text written to Claude Code
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  CLAUDE_FAMILY_MODELS,
  type ClaudeAgentDefinition,
  type ClaudeAgentFile,
  type RuntimeMode,
} from "@t3tools/contracts";

import { taskState } from "./lanes";

export { taskState, type TaskState } from "./lanes";
import { characterSkin, type CharacterSkin } from "./portraits/characters";
import {
  faceShape as resolveFaceShape,
  parsePortraitSpec,
  type FaceShape,
  type PortraitSpec,
} from "./portraits/portrait";

/** A Claude Code subagent from `~/.claude/agents`, with what VZN draws it as. */
export interface VznAgent extends ClaudeAgentFile {
  readonly label: string;
  readonly hex: string;
  readonly faceId: FaceId;
  readonly shapeId: ShapeId;
  readonly accessoryId: AccessoryId;
  /** The film, TV or game character whose face this agent wears, if any. */
  readonly character?: CharacterSkin;
  /** The pixel portrait drawn instead of the blob face: a custom one, else the character's. */
  readonly portraitSpec?: PortraitSpec;
  /** The head shape the portrait is drawn on. */
  readonly faceShape: FaceShape;
}

/** The colours Claude Code accepts in an agent's `color`, as VZN draws them. */
export const AGENT_COLORS = {
  yellow: "#f5c84c",
  orange: "#f0a33a",
  red: "#f2667f",
  pink: "#f27fd0",
  purple: "#a78bfa",
  blue: "#6aa6ff",
  cyan: "#5ad1e6",
  green: "#3ecf8e",
} as const;
export type AgentColor = keyof typeof AGENT_COLORS;

export const FACE_IDS = [
  "smile",
  "grin",
  "cool",
  "wink",
  "sleepy",
  "robot",
  "cat",
  "calm",
] as const;
export type FaceId = (typeof FACE_IDS)[number];

export const SHAPE_IDS = [
  "round",
  "square",
  "wide",
  "drop",
  "triangle",
  "diamond",
  "heart",
  "ghost",
] as const;
export type ShapeId = (typeof SHAPE_IDS)[number];

export const ACCESSORY_IDS = [
  "none",
  "crown",
  "tophat",
  "cap",
  "beanie",
  "party",
  "wizard",
  "chef",
  "hardhat",
  "grad",
  "headphones",
  "glasses",
  "bowtie",
  "halo",
  "bunny",
  "antenna",
  "flower",
] as const;
export type AccessoryId = (typeof ACCESSORY_IDS)[number];

const pick = <Id extends string>(ids: ReadonlyArray<Id>, value: string | undefined, fallback: Id) =>
  ids.find((id) => id === value) ?? fallback;

const agentLabel = (name: string) =>
  name
    .split("-")
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");

export function toVznAgent(
  file: ClaudeAgentFile,
  customStyles: ReadonlyArray<FaceShape> = [],
): VznAgent {
  const hex = AGENT_COLORS[file.color as AgentColor] ?? "#9a9aa0";
  const faceId = (FACE_IDS as ReadonlyArray<string>).includes(file.face ?? "")
    ? (file.face as FaceId)
    : FACE_IDS[
        [...file.name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % FACE_IDS.length
      ]!;
  const character = characterSkin(file.face);
  const portraitSpec = parsePortraitSpec(file.portrait) ?? character?.spec;
  return {
    ...file,
    // An agent named after its character is shown by the character's full name.
    label: character && character.id === file.name ? character.name : agentLabel(file.name),
    hex,
    faceId,
    shapeId: pick(SHAPE_IDS, file.shape, "round"),
    accessoryId: pick(ACCESSORY_IDS, file.accessory, "none"),
    ...(character ? { character } : {}),
    ...(portraitSpec ? { portraitSpec } : {}),
    faceShape: resolveFaceShape(file.faceStyle, customStyles),
  };
}

/** The lead first, then the rest by name. */
export function sortAgents(agents: ReadonlyArray<VznAgent>): ReadonlyArray<VznAgent> {
  return agents.toSorted((a, b) =>
    a.lead === b.lead ? a.name.localeCompare(b.name) : a.lead ? -1 : 1,
  );
}

export function leadAgent(agents: ReadonlyArray<VznAgent>): VznAgent | undefined {
  return agents.find((agent) => agent.lead);
}

export const agentTag = (agent: Pick<VznAgent, "name">) => `agent:${agent.name}`;

function agentForTitle(title: string, agents: ReadonlyArray<VznAgent>): VznAgent | undefined {
  const prefix = /^\s*\[([^\]]+)\]/.exec(title)?.[1]?.trim().toLowerCase();
  return prefix
    ? agents.find((agent) => agent.name === prefix || agent.label.toLowerCase() === prefix)
    : undefined;
}

/** A thread belongs to an agent by the `[Name]` title prefix the lead gives work it delegates, or its tag. */
export function agentForThread(
  thread: Pick<EnvironmentThreadShell, "title" | "source">,
  agents: ReadonlyArray<VznAgent>,
): VznAgent | undefined {
  // The title wins: a delegated thread inherits its lead's tags but is titled for its own agent.
  const titled = agentForTitle(thread.title, agents);
  const tags = thread.source.tags ?? [];
  return titled ?? agents.find((agent) => tags.includes(agentTag(agent)));
}

export const taskRouteParams = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) => ({
  taskEnvironmentId: thread.environmentId,
  taskId: thread.id,
});

/** Tasks are numbered in the order they started, so a number never changes once shown. */
export function taskNumber(
  thread: Pick<EnvironmentThreadShell, "id">,
  tasks: ReadonlyArray<Pick<EnvironmentThreadShell, "id" | "createdAt">>,
): number {
  const oldestFirst = tasks.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  return oldestFirst.findIndex((task) => task.id === thread.id) + 1;
}

/** A delegated title starts with `[Agent]`; the task itself is the rest. */
export function taskTitle(thread: Pick<EnvironmentThreadShell, "title">): string {
  return thread.title.replace(/^\s*\[[^\]]+\]\s*/, "");
}

/** Claude Code's `model` field, as the model this thread starts with. */
export function agentModel(agent: Pick<VznAgent, "model">): string {
  const model = agent.model?.trim();
  if (!model || model === "inherit") return CLAUDE_FAMILY_MODELS.opus;
  if (model === "opus" || model === "sonnet" || model === "haiku")
    return CLAUDE_FAMILY_MODELS[model];
  return model;
}

/** "claude-opus-5-6" reads as "Opus 5.6"; anything else is shown as written. */
export function modelLabel(model: string): string {
  const match = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(model);
  if (!match) return model;
  const [, family = "", major, minor] = match;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}.${minor}`;
}

export const PERMISSION_MODES = ["default", "acceptEdits", "bypassPermissions"] as const;
export type PermissionModeId = (typeof PERMISSION_MODES)[number];

/** Claude Code's `permissionMode`, as the matching VZN runtime mode. */
export function agentRuntimeMode(agent: Pick<VznAgent, "permissionMode">): RuntimeMode {
  switch (agent.permissionMode) {
    case "default":
      return "approval-required";
    case "acceptEdits":
      return "auto-accept-edits";
    case "plan":
      return "approval-required";
    default:
      return "full-access";
  }
}

export type AgentState = "working" | "needs-you" | "blocked" | "idle";

export function agentState(threads: ReadonlyArray<EnvironmentThreadShell>): AgentState {
  const states = threads.filter((thread) => thread.archivedAt === null).map(taskState);
  if (states.includes("needs-you")) return "needs-you";
  if (states.includes("running") || states.includes("queued")) return "working";
  const latest = threads[0];
  if (latest && taskState(latest) === "failed") return "blocked";
  return "idle";
}

export interface CrewCardTask {
  /** "working" while one of the agent's tasks runs or waits on you; "last" once it is idle. */
  readonly kind: "working" | "last";
  readonly title: string;
}

/** The task a crew card shows under the agent's description, or null when it has none. */
export function crewCardTask(threads: ReadonlyArray<EnvironmentThreadShell>): CrewCardTask | null {
  const live = threads.filter((thread) => thread.archivedAt === null);
  const active =
    live.find((thread) => taskState(thread) === "needs-you") ??
    live.find((thread) => {
      const state = taskState(thread);
      return state === "running" || state === "queued";
    });
  const thread = active ?? live[0] ?? threads[0];
  if (!thread) return null;
  const title = taskTitle(thread).trim();
  if (!title) return null;
  return { kind: active ? "working" : "last", title };
}

/** Threads grouped by the agent that owns them, newest first; unowned threads are left out. */
/**
 * A top-level chat with no agent of its own runs as the lead when it is the lead's orchestrator: a
 * project's coordinator, or a chat that handed work to the crew. Without this the lead reads
 * "Ready" while its own thread works.
 */
function isLeadThread(thread: EnvironmentThreadShell, crewParentIds: ReadonlySet<string>): boolean {
  if (thread.lineage.parentThreadId !== null) return false;
  return (thread.source.tags ?? []).includes(COORDINATOR_TAG) || crewParentIds.has(thread.id);
}

export function threadsByAgent(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
): ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>> {
  const grouped = new Map<string, EnvironmentThreadShell[]>();
  const owners = new Map(threads.map((thread) => [thread.id, agentForThread(thread, agents)]));
  const lead = leadAgent(agents);
  if (lead !== undefined) {
    // Parents of crew-owned threads, gathered once so each check is a lookup.
    const crewParentIds = new Set<string>();
    for (const thread of threads) {
      const parentId = thread.lineage.parentThreadId;
      if (parentId !== null && owners.get(thread.id) !== undefined) crewParentIds.add(parentId);
    }
    for (const thread of threads) {
      if (owners.get(thread.id) === undefined && isLeadThread(thread, crewParentIds)) {
        owners.set(thread.id, lead);
      }
    }
  }
  for (const thread of threads.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (thread.deletedAt !== null) continue;
    const agent = owners.get(thread.id);
    if (!agent) continue;
    // The native subagent run inside an agent's own task is part of that task, not another one.
    const parentId = thread.lineage.parentThreadId;
    if (parentId !== null && owners.get(parentId) === agent) continue;
    const list = grouped.get(agent.name) ?? [];
    list.push(thread);
    grouped.set(agent.name, list);
  }
  return grouped;
}

/** `m:ss` from an ISO start time to `nowMs`; "0:00" when unknown, unparseable or in the future. */
export function formatElapsed(from: string | null | undefined, nowMs: number) {
  const start = from ? Date.parse(from) : Number.NaN;
  if (!Number.isFinite(start)) return "0:00";
  const ms = Math.max(0, nowMs - start);
  return `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
}

export const AGENT_STATE_TONE: Record<AgentState, string> = {
  working: "#f5c84c",
  "needs-you": "#f0a33a",
  blocked: "#f2667f",
  idle: "#6e6e73",
};

/** VZN's starter crew, written to `~/.claude/agents` only when the user adds it. */
export const STARTER_CREW: ReadonlyArray<ClaudeAgentDefinition> = [
  {
    name: "homelander",
    role: "Lead",
    color: "blue",
    face: "homelander",
    lead: true,
    model: "opus",
    description:
      "Lead agent. Plans a task and hands each part to the crew member best suited for it.",
    prompt:
      "Your name in VZN is Homelander, and you are the lead agent. Read the task, make a short plan, then hand each part to the crew member best suited for it. Do small things yourself. Ask before anything irreversible. Keep each reply to 1-3 sentences plus cards, and leave the details in the threads or a report card.",
  },
  {
    name: "batman",
    role: "Researcher",
    color: "purple",
    face: "batman",
    model: "sonnet",
    description:
      "Researches the web, docs and the codebase. Use for finding sources and facts before work starts.",
    prompt:
      "Your name in VZN is Batman, and you are a researcher. Search the web, docs and the codebase. Cite every source, and finish with a short findings file.",
  },
  {
    name: "sherlock",
    role: "Analyst",
    color: "orange",
    face: "sherlock",
    model: "sonnet",
    description: "Reads documents and data and turns them into clear recommendations.",
    prompt:
      "Your name in VZN is Sherlock, and you are an analyst. Read documents and data carefully, then give clear recommendations with the evidence behind each one.",
  },
  {
    name: "tony",
    role: "Designer",
    color: "red",
    face: "tony",
    model: "opus",
    description: "Designs UI, layouts and images that match the project's existing style.",
    prompt:
      "Your name in VZN is Tony, and you are a designer. Design UI, layouts and images that match the project's existing style. Show options before committing to one.",
  },
  {
    name: "saul",
    role: "Writer",
    color: "yellow",
    face: "saul",
    model: "sonnet",
    permissionMode: "acceptEdits",
    description: "Writes copy, docs and release notes in plain language.",
    prompt:
      "Your name in VZN is Saul, and you are a writer. Write clear, plain copy and docs. Ask for approval before publishing anything.",
  },
  {
    name: "walter",
    role: "Builder",
    color: "green",
    face: "walter",
    model: "opus",
    description: "Writes, tests and fixes code. Use for any change to the codebase.",
    prompt:
      "Your name in VZN is Walter, and you are a builder. Write, test and fix code. Keep changes small and run the tests you touch.",
  },
  {
    name: "kratos",
    role: "Security",
    color: "cyan",
    face: "kratos",
    model: "opus",
    permissionMode: "default",
    tools: "Read, Grep, Glob, Bash",
    description: "Reviews changes for security issues. Use before shipping anything sensitive.",
    prompt:
      "Your name in VZN is Kratos, and you are a security reviewer. Review changes for security issues, and explain each finding with its risk and a fix. Do not change files.",
  },
];

/**
 * Prompts earlier builds wrote for a starter agent. A file still holding one was never edited, so it
 * is brought up to the current starter prompt; any other text is the user's and stays.
 */
const EARLIER_STARTER_PROMPTS: Readonly<Record<string, ReadonlyArray<string>>> = {
  homelander: [
    "Your name in VZN is Homelander, and you are the lead agent. Read the task, make a short plan, then hand each part to the crew member best suited for it. Do small things yourself. Ask before anything irreversible, and finish with a short summary of what each agent did.",
    "Your name in VZN is Homelander, and you are the lead agent. Read the task, make a short plan, then hand each part to the crew member best suited for it. Do small things yourself. Ask before anything irreversible. Keep each reply to 1-3 sentences plus cards, and leave the details in the threads.",
  ],
};

/**
 * Starter agent files nobody edited whose prompt an update changed, rewritten to the current one.
 * `expectedPrompt` is the prompt read, so the save skips a file edited since.
 */
export function outdatedStarterAgents(
  agents: ReadonlyArray<ClaudeAgentFile>,
): ReadonlyArray<{ readonly agent: ClaudeAgentDefinition; readonly expectedPrompt: string }> {
  return agents.flatMap(({ filePath: _filePath, ...agent }) => {
    const starter = STARTER_CREW.find((candidate) => candidate.name === agent.name);
    if (starter === undefined || agent.prompt.trim() === starter.prompt) return [];
    return EARLIER_STARTER_PROMPTS[agent.name]?.includes(agent.prompt.trim())
      ? [{ agent: { ...agent, prompt: starter.prompt }, expectedPrompt: agent.prompt }]
      : [];
  });
}

export const COORDINATOR_TAG = "vzn:coordinator";

/** Delegated threads inherit their lead's tags, so only a top-level thread is the coordinator. */
export function isCoordinatorThread(thread: Pick<EnvironmentThreadShell, "lineage" | "source">) {
  return (
    thread.lineage.parentThreadId === null && (thread.source.tags ?? []).includes(COORDINATOR_TAG)
  );
}

/** A thread a Space's lead started (delegated threads inherit the lead's tag), not the lead's own chat. */
export function isSpaceWorkThread(thread: Pick<EnvironmentThreadShell, "lineage" | "source">) {
  return (
    thread.lineage.parentThreadId !== null && (thread.source.tags ?? []).includes(COORDINATOR_TAG)
  );
}

/** Swaps an agent's old names for its new one in its instructions, so a new face doesn't leave "You are Atlas" behind. */
export function renameInPrompt(prompt: string, oldNames: ReadonlyArray<string>, newName: string) {
  const names = [...new Set(oldNames.map((name) => agentLabel(name).trim()))]
    .filter((name) => name.length > 1 && name !== newName)
    .toSorted((a, b) => b.length - a.length);
  if (names.length === 0) return prompt;
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return prompt.replace(new RegExp(`\\b(?:${escaped.join("|")})\\b`, "g"), newName);
}

/** A delegated task titled "[Name] ..." for a crew agent: the receipt a lead's handoff leaves. */
export function crewHandoffFor(
  title: string,
  agents: ReadonlyArray<VznAgent>,
): { readonly agent: VznAgent; readonly task: string } | null {
  const agent = agentForTitle(title, agents);
  if (agent === undefined) return null;
  return { agent, task: taskTitle({ title }) };
}
