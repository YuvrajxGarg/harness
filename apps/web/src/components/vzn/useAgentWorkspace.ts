import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  ProviderInstanceId,
  type ClaudeAgentDefinition,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useContext, useEffect, useRef } from "react";

import { newMessageId, newThreadId } from "~/lib/utils";
import { claudeAgentsList, claudeAgentsRemove, claudeAgentsSave } from "../../state/claudeAgents";
import { useWorkEnvironmentId } from "../../state/workEnvironment";
import { usePreparedConnection } from "../../state/session";
import { designSidekicks } from "./sidekicks/designSidekicks";
import { needsSidekickDesign, serializeSidekickRoster } from "./sidekicks/sidekicks";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import {
  agentModel,
  agentRuntimeMode,
  agentTag,
  outdatedStarterAgents,
  sortAgents,
  taskState,
  threadsByAgent,
  toVznAgent,
  type VznAgent,
} from "./agents";

const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");
const noAgents = Atom.make(AsyncResult.initial(true));
const listAtom = (environmentId: EnvironmentId | null) =>
  environmentId === null ? noAgents : claudeAgentsList({ environmentId, input: {} });

/** The Claude Code agents on the primary environment's host. */
export function useVznAgents() {
  const environmentId = useWorkEnvironmentId();
  const registry = useContext(RegistryContext);
  const atom = listAtom(environmentId);
  const result = useAtomValue(atom);
  const list = AsyncResult.getOrElse(result, () => null);
  const save = useAtomCommand(claudeAgentsSave);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const remove = useAtomCommand(claudeAgentsRemove);
  const refresh = () => registry.refresh(atom);

  // An update to a starter agent's prompt reaches files the user never edited. A dev or test build
  // shares the installed app's agents folder, so it leaves them alone.
  const refreshedStarters = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the agent files on disk in step with the current starter prompts, once per loaded list.
  useEffect(() => {
    if (environmentId === null || list === null || list.sharedWithInstalledApp) return;
    const outdated = outdatedStarterAgents(list.agents).filter(
      ({ agent }) => !refreshedStarters.current.has(`${environmentId}:${agent.name}`),
    );
    if (outdated.length === 0) return;
    for (const { agent } of outdated) {
      refreshedStarters.current.add(`${environmentId}:${agent.name}`);
    }
    // The server writes only while the file still holds the prompt read here.
    void Promise.all(
      outdated.map(({ agent, expectedPrompt }) =>
        save({ environmentId, input: { agent, expectedPrompt } }),
      ),
    ).then(() => registry.refresh(atom));
  }, [atom, environmentId, list, registry, save]);

  return {
    agents: sortAgents((list?.agents ?? []).map((file) => toVznAgent(file, list?.styles))),
    directory: list?.directory ?? null,
    sharedWithInstalledApp: list?.sharedWithInstalledApp ?? false,
    customFaces: {
      faces: list?.faces ?? [],
      directory: list?.facesDirectory || null,
      styles: list?.styles ?? [],
      stylesDirectory: list?.stylesDirectory || null,
      crewStyle: list?.agents.find((agent) => agent.lead)?.faceStyle,
      refresh,
    },
    loading: list === null && result._tag !== "Failure",
    saveAgent: async (agent: ClaudeAgentDefinition, previousName?: string) => {
      if (environmentId === null) return false;
      const isNew =
        previousName === undefined &&
        !(list?.agents ?? []).some((other) => other.name === agent.name);
      const saved = await save({
        environmentId,
        input: { agent, ...(previousName ? { previousName } : {}) },
      });
      // A new custom agent gets its sidekicks designed once, in the background. A dev or test
      // build writes the installed app's agents folder, so it never does this unasked.
      if (saved._tag === "Success" && isNew && prepared && !list?.sharedWithInstalledApp) {
        const created = toVznAgent({ ...agent, filePath: "" }, list?.styles);
        if (needsSidekickDesign(created)) {
          const crew = (list?.agents ?? []).map((file) => toVznAgent(file, list?.styles));
          void designSidekicks(prepared, created, crew).then(async (designed) => {
            if (designed === null) return;
            // Only the roster, written into the file as it is then, and never over one saved since.
            await save({
              environmentId,
              input: {
                agent: { ...agent, sidekicks: serializeSidekickRoster(designed) },
                onlyNewSidekicks: true,
              },
            });
            registry.refresh(atom);
          });
        }
      }
      if (saved._tag === "Success" && agent.lead) {
        // One lead at a time: the lead is who the Agents page hands new work to.
        for (const other of list?.agents ?? []) {
          if (other.lead && other.name !== agent.name && other.name !== previousName) {
            const { filePath: _filePath, ...definition } = other;
            await save({ environmentId, input: { agent: { ...definition, lead: false } } });
          }
        }
      }
      refresh();
      return saved._tag === "Success";
    },
    /** Gives every agent the same face style; each can still change its own afterwards. */
    applyFaceStyle: async (faceStyle: string) => {
      if (environmentId === null) return;
      for (const { filePath: _filePath, ...definition } of list?.agents ?? []) {
        if (definition.faceStyle === faceStyle) continue;
        await save({ environmentId, input: { agent: { ...definition, faceStyle } } });
      }
      refresh();
    },
    removeAgent: async (name: string) => {
      if (environmentId === null) return;
      await remove({ environmentId, input: { name } });
      refresh();
    },
    refresh,
  };
}

/** Agents, their threads, the projects a task can run in, and a way to start one. */
/** A project's home is its coordinator chat, with its threads and context beside it. */
export function openProjectChat(
  navigate: ReturnType<typeof useNavigate>,
  ref: ReturnType<typeof scopeThreadRef>,
) {
  const panels = useRightPanelStore.getState();
  panels.open(ref, "project-threads");
  panels.open(ref, "project-context");
  panels.open(ref, "project-threads");
  void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
}

export function useAgentWorkspace() {
  const roster = useVznAgents();
  const { agents } = roster;
  const allThreads = useVisibleThreadShells();
  const projects = sortScopedProjectsForSidebar(
    useProjects().filter((project) => project.archivedAt == null && !project.isScratch),
    allThreads,
    "updated_at",
  );
  const byAgent = threadsByAgent(allThreads, agents);
  const threads = [...byAgent.values()]
    .flat()
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  const navigate = useNavigate();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const setTag = useOrchestrationCommand(threadEnvironment.setTag);
  const createThread = useOrchestrationCommand(threadEnvironment.create);

  const startTask = async (
    agent: VznAgent,
    task: string,
    project: EnvironmentProject,
    options?: {
      readonly open?: boolean | "chat";
      readonly title?: string;
      readonly tags?: ReadonlyArray<string>;
      /** False keeps the thread in the project folder, as a coordinator that only delegates. */
      readonly worktree?: boolean;
      /** Overrides the agent's own model, as a project's coordinator model does. */
      readonly model?: string;
      /** Used when `model` is empty, as Settings > Orchestrator mode's coordinator model is. */
      readonly modelSelection?: ModelSelection | null;
    },
  ) => {
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const title = `[${agent.label}] ${options?.title ?? task.split("\n")[0]!.slice(0, 80)}`;
    const modelSelection: ModelSelection =
      !options?.model && options?.modelSelection
        ? options.modelSelection
        : { instanceId: CLAUDE_INSTANCE, model: options?.model || agentModel(agent) };
    const runtimeMode = agentRuntimeMode(agent);
    // Two agents editing one checkout overwrite each other, so a task that starts while another
    // runs in the same project gets its own worktree. A repository with a remote always does, so
    // every task lands on its own branch, ready for a pull request.
    const busySibling = threads.find(
      (thread) =>
        thread.environmentId === project.environmentId &&
        thread.projectId === project.id &&
        thread.worktreePath === null &&
        taskState(thread) === "running",
    );
    const created = await createThread({
      environmentId: project.environmentId,
      input: {
        threadId,
        projectId: project.id,
        title,
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        createdAt,
      },
    });
    if (created._tag !== "Success") return false;
    // The server reads this tag to run the thread as the agent, so it goes on before the turn.
    for (const tag of [agentTag(agent), ...(options?.tags ?? [])]) {
      await setTag({
        environmentId: project.environmentId,
        input: { threadId, tag, tagged: true },
      });
    }
    const started = await startTurn({
      environmentId: project.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: [],
          text: task,
        },
        modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        createdAt,
        ...(options?.worktree !== false && (busySibling || project.repositoryIdentity)
          ? {
              bootstrap: {
                prepareWorktree: {
                  projectCwd: project.workspaceRoot,
                  baseBranch: busySibling?.branch ?? "HEAD",
                },
                runSetupScript: true,
              },
            }
          : {}),
      },
    });
    if (started._tag !== "Success") return false;
    if (options?.open === "chat") {
      openProjectChat(navigate, scopeThreadRef(project.environmentId, threadId));
    } else if (options?.open !== false) {
      void navigate({
        to: "/task/$taskEnvironmentId/$taskId",
        params: { taskEnvironmentId: project.environmentId, taskId: threadId },
      });
    }
    return true;
  };

  /** A follow-up message to an agent's existing thread. */
  const sendToThread = async (thread: EnvironmentThreadShell, agent: VznAgent, text: string) => {
    const started = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: newMessageId(), role: "user", attachments: [], text },
        modelSelection: thread.modelSelection ?? {
          instanceId: CLAUDE_INSTANCE,
          model: agentModel(agent),
        },
        runtimeMode: agentRuntimeMode(agent),
        interactionMode: DEFAULT_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    return started._tag === "Success";
  };

  return { ...roster, allThreads, threads, byAgent, projects, startTask, sendToThread };
}
