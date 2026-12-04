import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowUpIcon, MessageSquareIcon, PencilIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { LiveAgentFace } from "./ShipMoment";
import { AgentFace } from "./AgentFace";
import {
  AGENT_STATE_TONE,
  agentForThread,
  agentState,
  crewCardTask,
  type CrewCardTask,
  leadAgent,
  STARTER_CREW,
  taskState,
  taskTitle,
  type VznAgent,
  taskRouteParams,
  toVznAgent,
} from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { AgentSettingsDialog } from "./VznAgentSettings";
import { ReviewButton } from "./VznApprovals";
import { ActivityList } from "./VznActivityPage";
import { flattenCrewTree } from "./crewTree";
import { useCrewTree } from "./useCrewTree";
import {
  AgentEditorDialog,
  AgentStateLabel,
  NewTaskDialog,
  ProjectSelect,
  SectionTitle,
  TaskStateLabel,
  VznPage,
} from "./VznParts";

const threadParams = (thread: EnvironmentThreadShell) =>
  buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));

export function VznAgentsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const workspace = useAgentWorkspace();
  const { agents, allThreads, byAgent, threads, projects, startTask, directory, loading } =
    workspace;
  const crewTree = useCrewTree(allThreads, agents);
  const [assigning, setAssigning] = useState<VznAgent | null | undefined>(undefined);
  const [editing, setEditing] = useState<VznAgent | null | undefined>(undefined);
  const [addingCrew, setAddingCrew] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const stateOf = (agent: VznAgent) => agentState(byAgent.get(agent.name) ?? []);
  const busy = new Set(agents.filter((agent) => stateOf(agent) === "working").map((a) => a.name));
  const needsYou = threads.filter(
    (thread) => thread.archivedAt === null && taskState(thread) === "needs-you",
  );

  const addStarterCrew = async () => {
    setAddingCrew(true);
    const taken = new Set(agents.map((agent) => agent.name));
    const missing = STARTER_CREW.filter((agent) => !taken.has(agent.name));
    // The React Compiler cannot compile try/finally without catch.
    await missing
      .reduce<Promise<unknown>>(
        (previous, agent) => previous.then(() => workspace.saveAgent(agent)),
        Promise.resolve(),
      )
      .finally(() => setAddingCrew(false));
  };

  return (
    <VznPage
      title={gt("Agents")}
      subtitle={
        agents.length > 0 ? (
          <T>
            <Var>{agents.length}</Var> Claude Code agents · <Var>{busy.size}</Var> working
          </T>
        ) : undefined
      }
      actions={
        <>
          <Button
            size="sm"
            variant="ghost"
            disabled={agents.length === 0}
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon />
            <T>Settings</T>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
            <PlusIcon />
            <T>New agent</T>
          </Button>
        </>
      }
    >
      {!loading && agents.length === 0 ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed p-10 text-center">
          <div className="flex gap-1.5">
            {STARTER_CREW.map((agent) => (
              <AgentFace
                key={agent.name}
                agent={toVznAgent({ ...agent, filePath: "" })}
                size={28}
              />
            ))}
          </div>
          <p className="max-w-md text-muted-foreground text-sm">
            <T>
              Agents are Claude Code subagents in your Claude folder. Add VZN's starter crew, a lead
              and six specialists, or make your own.
            </T>
          </p>
          <Button disabled={addingCrew} onClick={() => void addStarterCrew()}>
            <T>Add the starter crew</T>
          </Button>
        </div>
      ) : null}

      {agents.length > 0 ? (
        <LeadComposer
          agents={agents}
          stateOf={stateOf}
          projects={projects}
          onEdit={setEditing}
          onStart={startTask}
        />
      ) : null}

      {needsYou.length > 0 ? (
        <section className="grid gap-2">
          <SectionTitle>
            <T>Needs you</T>
          </SectionTitle>
          <TaskRows threads={needsYou} agents={agents} />
        </section>
      ) : null}

      {agents.length > 0 ? (
        <section className="grid gap-2">
          <SectionTitle>
            <T>Crew</T>
          </SectionTitle>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
            {agents.map((agent) => {
              const own = byAgent.get(agent.name) ?? [];
              const latest = own[0];
              return (
                <article
                  key={agent.name}
                  className="grid min-w-0 gap-3 rounded-xl border bg-card p-4"
                >
                  <header className="flex items-center gap-3">
                    <LiveAgentFace agent={agent} own={own} size={40} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate font-medium">{agent.label}</h3>
                        <AgentStateLabel state={stateOf(agent)} />
                      </div>
                      <p className="truncate text-muted-foreground text-xs">
                        {[agent.lead ? gt("Lead") : agent.role, agent.model ?? gt("Default model")]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={gt("Edit {name}", { name: agent.label })}
                      onClick={() => setEditing(agent)}
                    >
                      <PencilIcon />
                    </Button>
                  </header>
                  <div className="grid min-h-8 content-start gap-1.5">
                    <p className="line-clamp-2 text-muted-foreground text-xs">
                      {agent.description}
                    </p>
                    <CrewTaskPill task={crewCardTask(own)} />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="flex-1"
                      disabled={!latest}
                      onClick={() => {
                        if (latest) {
                          void navigate({
                            to: "/$environmentId/$threadId",
                            params: threadParams(latest),
                          });
                        }
                      }}
                    >
                      <MessageSquareIcon />
                      <T>Message</T>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => setAssigning(agent)}
                    >
                      <PlusIcon />
                      <T>Assign task</T>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {threads.length > 0 ? (
        <section className="grid gap-2">
          <SectionTitle
            action={
              <Link to="/tasks" className="text-muted-foreground text-xs hover:text-foreground">
                <T>View all</T>
              </Link>
            }
          >
            <T>Tasks</T>
          </SectionTitle>
          <TaskRows threads={threads.slice(0, 5)} agents={agents} />
        </section>
      ) : null}

      {threads.length > 0 ? (
        <section className="grid gap-2">
          <SectionTitle
            action={
              <Link to="/activity" className="text-muted-foreground text-xs hover:text-foreground">
                <T>View all</T>
              </Link>
            }
          >
            <T>Recent activity</T>
          </SectionTitle>
          <ActivityList nodes={flattenCrewTree(crewTree)} limit={6} />
        </section>
      ) : null}

      {assigning !== undefined ? (
        <NewTaskDialog
          open
          onOpenChange={(open) => {
            if (!open) setAssigning(undefined);
          }}
          agents={agents}
          busy={busy}
          {...(assigning ? { initialAgent: assigning } : {})}
          projects={projects}
          onStart={startTask}
        />
      ) : null}
      {settingsOpen ? (
        <AgentSettingsDialog open onOpenChange={setSettingsOpen} agents={agents} />
      ) : null}
      {editing !== undefined ? (
        <AgentEditorDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditing(undefined);
          }}
          agent={editing}
          directory={directory}
          sharedWithInstalledApp={workspace.sharedWithInstalledApp}
          customFaces={workspace.customFaces}
          onApplyStyleToCrew={workspace.applyFaceStyle}
          onSave={workspace.saveAgent}
          onRemove={workspace.removeAgent}
          crew={workspace.agents}
        />
      ) : null}
    </VznPage>
  );
}

const ORBIT_X = 210;
const ORBIT_Y = 84;

/** The agent's current or last task, cut to one line, with the full title on hover. */
function CrewTaskPill({ task }: { readonly task: CrewCardTask | null }) {
  const gt = useGT();
  if (!task) return null;
  const label =
    task.kind === "working"
      ? gt("Working: {task}", { task: task.title })
      : gt("Last: {task}", { task: task.title });
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant={task.kind === "working" ? "warning" : "secondary"}
            size="sm"
            data-crew-task={task.kind}
            className="min-w-0 max-w-full shrink cursor-default justify-start justify-self-start"
          />
        }
      >
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor: AGENT_STATE_TONE[task.kind === "working" ? "working" : "idle"],
          }}
        />
        <span className="truncate">{label}</span>
      </TooltipTrigger>
      <TooltipPopup className="max-w-80">{task.title}</TooltipPopup>
    </Tooltip>
  );
}

/** The lead with the crew around it, and a box that hands the lead a task. */
function LeadComposer({
  agents,
  stateOf,
  projects,
  onEdit,
  onStart,
}: {
  readonly agents: ReadonlyArray<VznAgent>;
  readonly stateOf: (agent: VznAgent) => ReturnType<typeof agentState>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onEdit: (agent: VznAgent) => void;
  readonly onStart: ReturnType<typeof useAgentWorkspace>["startTask"];
}) {
  const gt = useGT();
  const lead = leadAgent(agents) ?? agents[0]!;
  const crew = agents.filter((agent) => agent !== lead);
  const [task, setTask] = useState("");
  const [project, setProject] = useState<EnvironmentProject | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const target = project ?? projects[0];
  const canSend = target !== undefined && task.trim().length > 0 && !starting;
  const suggestions = [
    gt("Research competitor pricing pages"),
    gt("Design an onboarding empty state"),
    gt("Fix the flaky checkout test"),
    gt("Summarize this week's customer feedback"),
  ];

  // A phone is narrower than the desktop orbit, so the crew circles closer and taller.
  const phone = useMediaQuery("max-sm");
  const orbitX = phone ? 128 : ORBIT_X;
  const orbitY = phone ? 100 : ORBIT_Y;

  const send = async () => {
    if (!canSend) return;
    setStarting(true);
    const started = await onStart(lead, task.trim(), target).finally(() => setStarting(false));
    if (started) setTask("");
  };

  return (
    <section className="grid grid-cols-1 gap-3">
      <div className="relative mx-auto h-64 w-full max-w-xl sm:h-56">
        <button
          type="button"
          aria-label={gt("Edit {name}", { name: lead.label })}
          onClick={() => onEdit(lead)}
          className="absolute top-1/2 left-1/2 grid -translate-x-1/2 -translate-y-1/2 cursor-pointer justify-items-center gap-1 text-xs"
        >
          {/* A drop shadow follows the face's own outline, square emoticon or round buddy. */}
          <span className="block" style={{ filter: `drop-shadow(0 0 22px ${lead.hex}55)` }}>
            <AgentFace agent={lead} state={stateOf(lead)} size={80} animated />
          </span>
          <span className="font-medium">{lead.label}</span>
        </button>
        {crew.map((agent, index) => {
          // Offset by half a step so nobody sits directly above or below the lead.
          const angle = ((index + 0.5) / crew.length) * Math.PI * 2 - Math.PI / 2;
          return (
            <button
              key={agent.name}
              type="button"
              onClick={() => onEdit(agent)}
              className="absolute grid -translate-x-1/2 -translate-y-1/2 cursor-pointer justify-items-center gap-0.5 text-2xs text-muted-foreground transition-colors hover:text-foreground"
              style={{
                left: `calc(50% + ${Math.cos(angle) * orbitX}px)`,
                top: `calc(50% + ${Math.sin(angle) * orbitY}px)`,
              }}
            >
              <AgentFace agent={agent} state={stateOf(agent)} size={28} animated />
              {agent.label}
            </button>
          );
        })}
      </div>
      <form
        className="mx-auto w-full max-w-2xl rounded-2xl border bg-card p-3 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label={gt("Task")}
          className="min-h-14 w-full resize-none bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
          placeholder={gt("Ask {name} anything, or describe a task…", { name: lead.label })}
          value={task}
          onChange={(event) => setTask(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="mt-2 flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground text-xs">
            <AgentFace agent={lead} size={16} />
            <span className="truncate">
              {lead.lead ? (
                <T>
                  <Var>{lead.label}</Var> routes it to the right agent
                </T>
              ) : (
                <T>
                  Mark an agent as lead to route tasks; <Var>{lead.label}</Var> takes this one
                </T>
              )}
            </span>
          </span>
          <ProjectSelect projects={projects} value={target} onChange={setProject} />
          <Button type="submit" size="icon-sm" aria-label={gt("Start task")} disabled={!canSend}>
            <ArrowUpIcon />
          </Button>
        </div>
      </form>
      <div className="mx-auto flex max-w-2xl flex-wrap justify-center gap-2">
        {suggestions.map((suggestion) => (
          <Button
            key={suggestion}
            variant="outline"
            size={phone ? "sm-multiline" : "xs"}
            className="max-w-full"
            onClick={() => setTask(suggestion)}
          >
            {suggestion}
          </Button>
        ))}
      </div>
      {projects.length === 0 ? (
        <p className="text-center text-muted-foreground text-sm">
          <T>Add a project first. Agents work inside a project folder.</T>
        </p>
      ) : null}
    </section>
  );
}

function TaskRows({
  threads,
  agents,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly agents: ReadonlyArray<VznAgent>;
}) {
  return (
    <ul className="divide-y rounded-xl border">
      {threads.map((thread) => {
        const agent = agentForThread(thread, agents);
        return (
          <li
            key={`${thread.environmentId}:${thread.id}`}
            className="flex items-center gap-2 pr-3 transition-colors hover:bg-accent"
          >
            <Link
              to="/task/$taskEnvironmentId/$taskId"
              params={taskRouteParams(thread)}
              className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-sm"
            >
              {agent ? <AgentFace agent={agent} size={18} /> : null}
              <span className="w-16 shrink-0 truncate text-muted-foreground">{agent?.label}</span>
              <span className="min-w-0 flex-1 truncate">{taskTitle(thread)}</span>
              <TaskStateLabel state={taskState(thread)} />
            </Link>
            {taskState(thread) === "needs-you" ? <ReviewButton thread={thread} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
