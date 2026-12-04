import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BookOpenIcon,
  ChevronDownIcon,
  CornerDownLeftIcon,
  GitBranchIcon,
  HistoryIcon,
  ListChecksIcon,
  ListTodoIcon,
  PinIcon,
  PinOffIcon,
  SettingsIcon,
  Trash2Icon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { availableModelSelection } from "../settings/orchestratorMode.logic";
import { isElectron } from "../../env";
import { readLocalApi } from "../../localApi";
import { claudeProjectNotes } from "../../state/claudeAgents";
import { projectEnvironment } from "../../state/projects";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useEnvironmentQuery } from "../../state/query";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AgentFace } from "./AgentFace";
import { agentModel, COORDINATOR_TAG, isCoordinatorThread, modelLabel } from "./agents";
import { SpacePlusMenu, SpaceUsageRing } from "./SpaceComposerParts";
import { ProjectContext, SpaceThreadBoard } from "./ProjectPanels";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { useSpaceActions, useSpaceEntries } from "./SpaceParts";
import { pendingSpacePrompts } from "./spacePrompt";
import { openProjectChat, useAgentWorkspace } from "./useAgentWorkspace";
import { VoiceTextarea } from "./VoiceTextarea";
import { useVznPrefs } from "./vznPrefs";

// Prompts go to the agent, so they stay English.
const RECENT_WORK_PROMPT =
  "Look over the recent work in this space's folders and repos, tell me where things stand, and suggest what to pick up next.";
const PLAN_PROMPT =
  "Make a plan for this space: split the work into threads, say what each one does, and wait for my go before starting.";
const TOOLS_PROMPT =
  "Check which of my connected tools, plugins and MCP servers fit this space, and how you would use them here.";

type Starter = {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly run: () => void;
};

function formatDivider(iso: string) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(date, today)) return { day: "today" as const, time };
  if (sameDay(date, yesterday)) return { day: "yesterday" as const, time };
  return {
    day: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    time,
  };
}

/**
 * A Space before its first message: its chat on the left, its threads and context on the right.
 * The first message starts the orchestrator, and the Space then opens as that chat with the same
 * Threads and Context panel beside it.
 */
export function VznProjectWorkspace({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { agents, allThreads, projects, startTask } = useAgentWorkspace();
  const entries = useSpaceEntries();
  const actions = useSpaceActions();
  const yourName = useVznPrefs().yourName.trim();
  const [message, setMessage] = useState(() => pendingSpacePrompts.get(projectId) ?? "");
  const [sending, setSending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tab, setTab] = useState<"threads" | "context">("threads");
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const notes = useEnvironmentQuery(claudeProjectNotes({ environmentId, input: { projectId } }));
  const environmentSettings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  // A removed model, or one picked from another environment's list, falls back to the lead's.
  const coordinatorDefault = availableModelSelection(
    resolveProjectSettings(environmentSettings, projectId).settings.orchestratorCoordinatorModel,
    providerInstanceEntriesFor(providers, environmentSettings, projectId),
  );
  const space = entries.find(
    (entry) => entry.project.environmentId === environmentId && entry.project.id === projectId,
  );
  const project =
    space?.project ??
    projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
    );
  const coordinator = allThreads.find(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.projectId === projectId &&
      thread.archivedAt === null &&
      isCoordinatorThread(thread),
  );
  const coordinatorId = coordinator?.id ?? null;
  const spaceThreads = space?.threads ?? [];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once the orchestrator exists the Space is its chat, a route of its own
  useEffect(() => {
    if (coordinatorId !== null)
      openProjectChat(navigate, scopeThreadRef(environmentId, coordinatorId));
  }, [coordinatorId, environmentId, navigate]);
  const lead = agents.find((agent) => agent.lead) ?? agents[0];

  if (!project || coordinator) {
    return (
      <SidebarInset className="h-dvh min-h-0">
        <WorkspacePageHeader electron={isElectron} />
        <p className="px-8 py-10 text-muted-foreground text-sm">
          {project ? <T>Opening the space…</T> : <T>This space is loading or was deleted.</T>}
        </p>
      </SidebarInset>
    );
  }

  const send = async (draft = message) => {
    const text = draft.trim();
    if (text === "" || !lead || sending) return;
    setSending(true);
    const ok = await startTask(lead, text, project, {
      title: project.title,
      tags: [COORDINATOR_TAG],
      worktree: false,
      open: "chat",
      model: notes.data?.coordinatorModel ?? "",
      modelSelection: coordinatorDefault,
    });
    setSending(false);
    if (ok) {
      pendingSpacePrompts.delete(projectId);
      setMessage("");
    } else toastManager.add({ type: "error", title: gt("The message could not be sent") });
  };

  const addFolder = async () => {
    const path = await readLocalApi()
      ?.dialogs.pickFolder()
      .catch(() => null);
    if (!path) return;
    const name =
      path
        .replace(/[\\/]+$/, "")
        .split(/[\\/]/)
        .at(-1) || path;
    const result = await updateProject({
      environmentId,
      input: { projectId, trackFolders: [{ path, name }] },
    });
    if (result._tag !== "Success")
      toastManager.add({ type: "error", title: gt("Could not add the folder") });
    else setTab("context");
  };
  const prefill = (text: string) => {
    setMessage(text);
    document.querySelector<HTMLTextAreaElement>("[data-space-composer] textarea")?.focus();
  };
  const starters: ReadonlyArray<Starter> = [
    {
      label: gt("Pick up recent work"),
      icon: HistoryIcon,
      run: () => prefill(RECENT_WORK_PROMPT),
    },
    { label: gt("Add a repo"), icon: GitBranchIcon, run: () => setTab("context") },
    {
      label: gt("Make a plan"),
      icon: ListChecksIcon,
      run: () => prefill(PLAN_PROMPT),
    },
    {
      label: gt("Use my tools"),
      icon: WrenchIcon,
      run: () => prefill(TOOLS_PROMPT),
    },
  ];
  const divider = formatDivider(project.createdAt);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col">
          <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
            <ProjectFavicon project={project} className="size-4" />
            <span className="ml-1 truncate font-medium text-sm">{project.title}</span>
            {space ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="[-webkit-app-region:no-drag]"
                      aria-label={gt("Space actions")}
                    />
                  }
                >
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup align="start">
                  {space.archived ? null : (
                    <MenuItem onClick={() => void actions.setPinned(space, !space.pinned)}>
                      {space.pinned ? <PinOffIcon /> : <PinIcon />}
                      {space.pinned ? gt("Unpin") : gt("Pin")}
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => setSettingsOpen(true)}>
                    <SettingsIcon />
                    <T>Settings</T>
                  </MenuItem>
                  {space.ownFolder ? (
                    <MenuItem onClick={() => void actions.setArchived(space, !space.archived)}>
                      {space.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                      {space.archived ? gt("Restore") : gt("Archive")}
                    </MenuItem>
                  ) : null}
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    onClick={async () => {
                      if (await actions.remove(space))
                        void navigate({ to: "/agent-projects", search: {} });
                    }}
                  >
                    <Trash2Icon />
                    <T>Delete</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null}
            <span className="flex-1" />
            <Button
              size="icon-xs"
              variant="ghost"
              className="[-webkit-app-region:no-drag]"
              aria-label={gt("Space settings")}
              onClick={() => setSettingsOpen(true)}
            >
              <SettingsIcon />
            </Button>
          </WorkspacePageHeader>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
            <div className="mx-auto grid w-full max-w-2xl gap-4 px-6 pt-6">
              <div className="flex items-center gap-3 text-muted-foreground text-xs">
                <span className="h-px flex-1 bg-border" />
                {divider.day === "today" ? (
                  <T>
                    Today at <Var>{divider.time}</Var>
                  </T>
                ) : divider.day === "yesterday" ? (
                  <T>
                    Yesterday at <Var>{divider.time}</Var>
                  </T>
                ) : (
                  <T>
                    <Var>{divider.day}</Var> at <Var>{divider.time}</Var>
                  </T>
                )}
                <span className="h-px flex-1 bg-border" />
              </div>
              <p className="text-sm leading-relaxed">
                {yourName === "" ? (
                  <T>
                    Hi, excited to get started on <Var>{project.title}</Var>. Here are a few ways to
                    begin.
                  </T>
                ) : (
                  <T>
                    Hi <Var>{yourName}</Var>, excited to get started on <Var>{project.title}</Var>.
                    Here are a few ways to begin.
                  </T>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                {starters.map((starter) => (
                  <Button key={starter.label} size="sm" variant="secondary" onClick={starter.run}>
                    <starter.icon />
                    {starter.label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <div className="mx-auto w-full max-w-2xl px-6 pb-5">
            <div data-space-composer>
              <VoiceTextarea
                ownerKey={`project-message:${project.id}`}
                rows={1}
                unstyled
                className="[&_textarea]:resize-none"
                value={message}
                disabled={!lead}
                placeholder={
                  lead ? gt("Ask a question or start a task…") : gt("Add a lead agent first.")
                }
                onValueChange={setMessage}
                submitKey="enter"
                onSend={(text) => void send(text)}
                inlineEnd={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt("Send")}
                    disabled={!lead || sending || message.trim() === ""}
                    onClick={() => void send()}
                  >
                    <CornerDownLeftIcon />
                  </Button>
                }
                footerStart={
                  <SpacePlusMenu
                    onAddFolder={() => void addFolder()}
                    onAddRepo={() => setTab("context")}
                    onInstructions={() => setTab("context")}
                  />
                }
                footerEnd={
                  <>
                    {lead ? (
                      <span className="flex items-center gap-1.5 px-1 text-muted-foreground text-sm">
                        <AgentFace agent={lead} size={16} />
                        {modelLabel(
                          notes.data?.coordinatorModel ||
                            coordinatorDefault?.model ||
                            agentModel(lead),
                        )}
                      </span>
                    ) : null}
                    <SpaceUsageRing environmentId={environmentId} />
                  </>
                }
              />
            </div>
          </div>
        </section>
        <aside className="hidden w-[min(44%,32rem)] shrink-0 flex-col border-l md:flex">
          <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
            {(
              [
                ["threads", gt("Threads"), ListTodoIcon],
                ["context", gt("Context"), BookOpenIcon],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                data-active={tab === id}
                className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-muted-foreground text-sm [-webkit-app-region:no-drag] hover:text-foreground data-[active=true]:bg-muted data-[active=true]:text-foreground"
                onClick={() => setTab(id)}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </WorkspacePageHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "threads" ? (
              <div className="flex h-full flex-col gap-3 p-3">
                {spaceThreads.length > 0 ? (
                  <SpaceThreadBoard
                    threads={spaceThreads}
                    onOpen={(thread) =>
                      openProjectChat(navigate, scopeThreadRef(thread.environmentId, thread.id))
                    }
                  />
                ) : (
                  <div className="grid flex-1 place-content-center justify-items-center gap-3 px-6 text-center">
                    <div className="flex gap-2">
                      {[ListTodoIcon, GitBranchIcon, WrenchIcon].map((Icon) => (
                        <span
                          key={Icon.displayName ?? String(Icon)}
                          className="flex size-10 items-center justify-center rounded-lg border bg-card"
                        >
                          <Icon className="size-4 text-muted-foreground" />
                        </span>
                      ))}
                    </div>
                    <p className="max-w-56 text-muted-foreground text-sm">
                      <T>No threads yet. Ask for some work and it will show up here.</T>
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3">
                <ProjectContext environmentId={environmentId} projectId={projectId} />
              </div>
            )}
          </div>
        </aside>
      </div>
      {settingsOpen ? (
        <ProjectSettingsDialog
          environmentId={environmentId}
          projectId={projectId}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </SidebarInset>
  );
}
