import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { T, useGT, Var } from "gt-react";
import * as Schema from "effect/Schema";
import {
  MessageSquareIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useNowSecond } from "../../hooks/useNowSecond";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { AgentFace } from "./AgentFace";
import { LiveAgentFace, ShipMomentHost } from "./ShipMoment";
import { openAgentDialog, useAgentDialog } from "./agentDialogs";
import {
  AGENT_STATE_TONE,
  agentModel,
  agentState,
  formatElapsed,
  modelLabel,
  taskState,
  taskTitle,
  type AgentState,
  type VznAgent,
} from "./agents";
import { spaceOfThread, useRouteThread, useSpaceProjectKeys } from "./SpaceParts";
import { listSpaces } from "./spaces";
import { listHandoffs } from "./handoffs";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { CrewTree } from "./VznCrewTree";
import { crewNodeIsLive } from "./crewTree";
import { useCrewTree } from "./useCrewTree";
import { HandoffPreview } from "./VznHandoffBoard";
import { VznAgentToasts } from "./VznApprovals";
import { setVznPrefs, useVznPrefs } from "./vznPrefs";
import { ActivityPixel } from "./pixel/PixelIcon";
import { PixelWord } from "./pixel/PixelWord";
import { VERB_ACTIVITY } from "./pixel/pixelToolActivity";
import { usePixelWord } from "./pixel/usePixelWord";
import { useLiveVerbLabel, useTaskLive, type TaskLive } from "./useTaskLive";
import { AgentEditorDialog, NewTaskDialog, useAgentStateLabel } from "./VznParts";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function formatTokens(tokens: number) {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens);
}

function useStatusLine() {
  const gt = useGT();
  return (
    agent: VznAgent,
    state: AgentState,
    focus: EnvironmentThreadShell | undefined,
    live: TaskLive | null,
  ) => {
    if (state === "working") return live?.detail ?? (focus ? taskTitle(focus) : gt("Working"));
    if (state === "needs-you") {
      return gt("Waiting for approval · {task}", { task: focus ? taskTitle(focus) : "" });
    }
    if (state === "blocked") {
      const error = focus?.runtime?.lastError?.split("\n")[0] ?? gt("Something went wrong");
      return gt("Blocked: {error}", { error });
    }
    return agent.role ? gt("Ready · {role}", { role: agent.role }) : gt("Ready");
  };
}

function focusTask(own: ReadonlyArray<EnvironmentThreadShell>) {
  return (
    own.find((thread) => taskState(thread) === "needs-you") ??
    own.find((thread) => taskState(thread) === "running") ??
    own[0]
  );
}

/** Who an agent is, what it is doing, and the two things you do with one. */
function AgentProfileCard({
  agent,
  own,
  live,
}: {
  readonly agent: VznAgent;
  readonly own: ReadonlyArray<EnvironmentThreadShell>;
  readonly live: TaskLive | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const stateLabel = useAgentStateLabel();
  const statusLine = useStatusLine();
  const state = agentState(own);
  const focus = focusTask(own);
  const [openedAt] = useState(() => Date.now());
  const weekAgo = openedAt - WEEK_MS;
  const thisWeek = own.filter((thread) => Date.parse(thread.createdAt) >= weekAgo).length;
  const permission =
    agent.permissionMode === "default"
      ? gt("Ask first")
      : agent.permissionMode === "acceptEdits"
        ? gt("Safe actions")
        : gt("Full");
  const facts = [
    { label: gt("Model"), value: modelLabel(agentModel(agent)) },
    { label: gt("Tools"), value: agent.tools ?? gt("All tools") },
    { label: gt("Permissions"), value: permission },
    { label: gt("This week"), value: gt("{count} tasks", { count: thisWeek }) },
  ];
  return (
    <div className="grid w-72 gap-3 p-1">
      <div className="flex items-center gap-3">
        <LiveAgentFace agent={agent} own={own} size={48} />
        <div className="min-w-0">
          <div className="font-medium">{agent.label}</div>
          <div className="text-muted-foreground text-xs">
            {agent.role ?? (agent.lead ? gt("Lead agent") : gt("Crew agent"))}
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs">
            <span
              aria-hidden
              className="size-1.5 rounded-full"
              style={{ backgroundColor: AGENT_STATE_TONE[state] }}
            />
            {stateLabel(state)}
          </span>
        </div>
      </div>
      <div className="grid gap-1">
        <span className="text-muted-foreground text-xs">
          <T>Now</T>
        </span>
        <span className="text-sm">{statusLine(agent, state, focus, live)}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        {facts.map((fact) => (
          <div key={fact.label} className="contents">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="truncate">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {own.length > 0 ? (
        <div className="grid gap-1">
          <span className="text-muted-foreground text-xs">
            <T>Recent</T>
          </span>
          <ol className="grid gap-0.5">
            {own.slice(0, 4).map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  className="w-full cursor-pointer truncate text-left text-xs hover:underline"
                  onClick={() =>
                    void navigate({
                      to: "/task/$taskEnvironmentId/$taskId",
                      params: { taskEnvironmentId: thread.environmentId, taskId: thread.id },
                    })
                  }
                >
                  {taskTitle(thread)}
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          onClick={() => {
            if (focus) {
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(focus.environmentId, focus.id)),
              });
            } else {
              openAgentDialog({ kind: "assign", agent });
            }
          }}
        >
          <MessageSquareIcon />
          <T>Message</T>
        </Button>
        <Button
          size="sm"
          className="flex-1"
          onClick={() => openAgentDialog({ kind: "assign", agent })}
        >
          <PlusIcon />
          <T>Assign task</T>
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Edit {name}", { name: agent.label })}
          onClick={() => openAgentDialog({ kind: "edit", agent })}
        >
          <PencilIcon />
        </Button>
      </div>
    </div>
  );
}

/** One agent in the right panel; click it for its profile card. */
function AgentPresence({
  agent,
  own,
  compact = false,
}: {
  readonly agent: VznAgent;
  readonly own: ReadonlyArray<EnvironmentThreadShell>;
  readonly compact?: boolean;
}) {
  const stateLabel = useAgentStateLabel();
  const verbLabel = useLiveVerbLabel();
  const statusLine = useStatusLine();
  const state = agentState(own);
  const focus = focusTask(own);
  const running = own.find((thread) => taskState(thread) === "running");
  const live = useTaskLive(running, running !== undefined);
  const progress = live?.progress;
  const verbWord = usePixelWord(
    live ? VERB_ACTIVITY[live.verb] : null,
    running?.id ?? agent.name,
    running?.latestRun?.startedAt ?? null,
  );
  const tone = (
    <span
      aria-hidden
      className="size-1.5 rounded-full"
      style={{ backgroundColor: AGENT_STATE_TONE[state] }}
    />
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={agent.label}
            className={
              compact
                ? "flex cursor-pointer justify-center rounded-md p-1.5 hover:bg-accent"
                : "grid w-full cursor-pointer gap-1 rounded-lg px-2 py-2 text-left hover:bg-accent"
            }
          />
        }
      >
        {compact ? (
          <LiveAgentFace agent={agent} own={own} size={22} />
        ) : (
          <>
            <span className="flex items-center gap-2">
              <LiveAgentFace agent={agent} own={own} size={20} />
              <span className="flex-1 truncate font-medium text-sm">{agent.label}</span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                {live ? (
                  <ActivityPixel
                    activity={VERB_ACTIVITY[live.verb]}
                    seed={running?.id ?? agent.name}
                  >
                    {tone}
                  </ActivityPixel>
                ) : (
                  tone
                )}
                {live ? (
                  <PixelWord word={verbWord} plain={verbLabel(live.verb)} />
                ) : (
                  stateLabel(state)
                )}
              </span>
            </span>
            <span className="truncate pl-7 text-muted-foreground text-xs">
              {statusLine(agent, state, focus, live)}
            </span>
            {state !== "idle" ? (
              <span className="ml-7 h-0.5 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full"
                  style={{
                    backgroundColor: AGENT_STATE_TONE[state],
                    width: progress
                      ? `${Math.max(8, (progress.done / progress.total) * 100)}%`
                      : state === "working"
                        ? "40%"
                        : "100%",
                  }}
                />
              </span>
            ) : null}
          </>
        )}
      </PopoverTrigger>
      <PopoverPopup side="left" align="start">
        <AgentProfileCard agent={agent} own={own} live={live} />
      </PopoverPopup>
    </Popover>
  );
}

function RunFooter({ thread }: { readonly thread: EnvironmentThreadShell | undefined }) {
  if (thread === undefined || taskState(thread) !== "running") return null;
  // Keyed so a new running task starts with fresh live state.
  return <RunStats key={`${thread.environmentId}:${thread.id}`} thread={thread} />;
}

/** Mounted only while a task runs, so the one-second clock ticks only then. */
function RunStats({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const live = useTaskLive(thread, true);
  // Elapsed is derived from the clock, so it needs a ticking "now"; the shell does not change
  // every second on its own.
  const nowMs = useNowSecond();
  const stats = [
    { label: <T>Run</T>, value: live?.runOrdinal ? `#${live.runOrdinal}` : "–" },
    {
      label: <T>Elapsed</T>,
      value: formatElapsed(thread.latestRun?.startedAt ?? thread.createdAt, nowMs),
    },
    { label: <T>Tokens</T>, value: live ? formatTokens(live.tokens) : "–" },
  ];
  return (
    <div className="grid grid-cols-3 gap-2 border-t px-3 py-2.5">
      {stats.map((stat, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- three fixed stats in a fixed order
        <div key={index} className="grid">
          <span className="text-2xs text-muted-foreground">{stat.label}</span>
          <span className="font-mono text-xs tabular-nums">{stat.value}</span>
        </div>
      ))}
    </div>
  );
}

/** The reference's bottom bar: who is working, the branch of the running task, and motion. */
function StatusStrip({
  working,
  workingTasks,
  needsYou,
  branch,
}: {
  readonly working: ReadonlyArray<VznAgent>;
  /** Running or queued tasks; one agent can run several, so this can exceed `working.length`. */
  readonly workingTasks: number;
  readonly needsYou: number;
  readonly branch: string | null;
}) {
  const gt = useGT();
  const prefs = useVznPrefs();
  return (
    <div className="flex items-center gap-2 border-t px-3 py-1.5 text-2xs text-muted-foreground">
      {working.length > 0 ? (
        <span className="flex -space-x-1">
          {working.slice(0, 4).map((agent) => (
            <AgentFace key={agent.name} agent={agent} size={12} />
          ))}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">
        {working.length > 0
          ? gt("{count, plural, one {{count} agent working} other {{count} agents working}}", {
              count: working.length,
            })
          : gt("All agents ready")}
        {workingTasks > working.length
          ? ` · ${gt("{count, plural, one {{count} task} other {{count} tasks}}", { count: workingTasks })}`
          : ""}
        {needsYou > 0 ? ` · ${gt("{count} need you", { count: needsYou })}` : ""}
        {branch ? ` · ${branch}` : ""}
      </span>
      <button
        type="button"
        className="cursor-pointer hover:text-foreground"
        onClick={() => setVznPrefs({ motion: prefs.motion === "full" ? "reduced" : "full" })}
      >
        {prefs.motion === "full" ? gt("Motion: Full") : gt("Motion: Reduced")}
      </button>
    </div>
  );
}

function AgentDialogHost() {
  const dialog = useAgentDialog();
  const workspace = useAgentWorkspace();
  const { agents, byAgent, projects, startTask, directory, allThreads } = workspace;
  const toasts = (
    <>
      <VznAgentToasts agents={agents} threads={allThreads} />
      <ShipMomentHost agents={agents} threads={allThreads} />
    </>
  );
  if (dialog === null) return toasts;
  const close = (open: boolean) => {
    if (!open) openAgentDialog(null);
  };
  if (dialog.kind === "assign") {
    const busy = new Set(
      agents
        .filter((agent) => agentState(byAgent.get(agent.name) ?? []) === "working")
        .map((agent) => agent.name),
    );
    return (
      <>
        {toasts}
        <NewTaskDialog
          open
          onOpenChange={close}
          agents={agents}
          busy={busy}
          {...(dialog.agent ? { initialAgent: dialog.agent } : {})}
          projects={projects}
          onStart={startTask}
        />
      </>
    );
  }
  return (
    <>
      {toasts}
      <AgentEditorDialog
        open
        onOpenChange={close}
        agent={dialog.agent}
        directory={directory}
        sharedWithInstalledApp={workspace.sharedWithInstalledApp}
        customFaces={workspace.customFaces}
        onApplyStyleToCrew={workspace.applyFaceStyle}
        onSave={workspace.saveAgent}
        onRemove={workspace.removeAgent}
        crew={workspace.agents}
      />
    </>
  );
}

/** The right-hand agents panel from the reference: who is active, who is ready, and the run. */
export function VznAgentsRail() {
  const gt = useGT();
  const { agents, allThreads, byAgent, threads, sendToThread } = useAgentWorkspace();
  const handoffs = listHandoffs(threads, allThreads, agents);
  // Each agent's live helpers, nested under it: sidekicks, native subagents and handed-on work.
  const crewTree = useCrewTree(allThreads, agents);
  const liveTree = crewTree.filter(crewNodeIsLive);
  const helpersOf = (agent: VznAgent) =>
    liveTree
      .filter((node) => node.agent?.name === agent.name)
      .flatMap((node) => node.children.filter(crewNodeIsLive));
  const route = useRouteThread();
  const [openPreference, setOpenPreference] = useLocalStorage(
    "vzn:agents-rail-open",
    true,
    Schema.Boolean,
  );
  // Below 1440px the open panel would squeeze the chat, so it starts as the icon strip there and
  // opens only for this visit when asked.
  // A Space already shows its threads beside the chat, so the rail folds there too.
  const spaceProjects = useSpaceProjectKeys();
  const inSpace = spaceOfThread(listSpaces(allThreads, spaceProjects), route) !== undefined;
  const roomy = useMediaQuery({ min: 1440 }) && !inSpace;
  const [peek, setPeek] = useState(false);
  const open = roomy ? openPreference : peek;
  const setOpen = (next: boolean) => {
    if (roomy) setOpenPreference(next);
    else setPeek(next);
  };
  const shown = agents.length === 0 ? "none" : open ? "open" : "closed";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page-wide CSS how wide the panel is, so fixed workspace controls clear it
  useEffect(() => {
    document.documentElement.dataset.vznRail = shown;
    return () => {
      delete document.documentElement.dataset.vznRail;
    };
  }, [shown]);
  if (agents.length === 0) return <AgentDialogHost />;
  const stateOf = (agent: VznAgent) => agentState(byAgent.get(agent.name) ?? []);
  const active = agents.filter((agent) => stateOf(agent) !== "idle");
  const idle = agents.filter((agent) => stateOf(agent) === "idle");
  const runningTask = threads.find((thread) => taskState(thread) === "running");

  if (!open) {
    return (
      <aside className="hidden w-11 shrink-0 flex-col items-center gap-1 border-l bg-background py-2 wco:pt-(--vzn-rail-collapsed-top) lg:flex">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Show agents panel")}
          onClick={() => setOpen(true)}
        >
          <PanelRightOpenIcon />
        </Button>
        {agents.map((agent) => (
          <AgentPresence
            key={agent.name}
            agent={agent}
            own={byAgent.get(agent.name) ?? []}
            compact
          />
        ))}
        <AgentDialogHost />
      </aside>
    );
  }

  return (
    <aside className="hidden w-72 shrink-0 flex-col border-l bg-background lg:flex">
      <div
        className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between border-b pl-3"
        style={{ paddingRight: "calc(var(--vzn-native-controls-width, 0px) + 0.75rem)" }}
      >
        <span className="font-medium text-sm">
          <T>Agents</T>
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Hide agents panel")}
          onClick={() => setOpen(false)}
        >
          <PanelRightCloseIcon />
        </Button>
      </div>
      {handoffs.length > 0 ? (
        <div className="shrink-0 border-b px-1.5 py-3">
          <HandoffPreview handoffs={handoffs} />
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-1.5 py-3">
        {[
          { key: "active", title: <T>Active</T>, list: active },
          { key: "idle", title: <T>Idle</T>, list: idle },
        ].map((group) =>
          group.list.length > 0 ? (
            <section key={group.key} className="grid gap-0.5">
              <h3 className="flex justify-between px-2 font-medium text-2xs text-muted-foreground uppercase tracking-wide">
                {group.title}
                <span>
                  <Var>{group.list.length}</Var>
                </span>
              </h3>
              {group.list.map((agent) => {
                const helpers = helpersOf(agent);
                return (
                  <div key={agent.name} className="grid">
                    <AgentPresence agent={agent} own={byAgent.get(agent.name) ?? []} />
                    {helpers.length > 0 ? (
                      <div className="ml-4 border-l pl-1.5" data-crew-tree="rail">
                        <CrewTree nodes={helpers} compact onSend={sendToThread} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </section>
          ) : null,
        )}
      </div>
      <RunFooter thread={runningTask} />
      <StatusStrip
        working={agents.filter((agent) => stateOf(agent) === "working")}
        workingTasks={
          threads.filter((thread) => {
            const state = taskState(thread);
            return thread.archivedAt === null && (state === "running" || state === "queued");
          }).length
        }
        needsYou={threads.filter((thread) => taskState(thread) === "needs-you").length}
        branch={runningTask?.branch ?? null}
      />
      <AgentDialogHost />
    </aside>
  );
}
