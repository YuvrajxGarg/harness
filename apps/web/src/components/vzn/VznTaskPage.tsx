import { hiddenCardTapIds } from "@t3tools/shared/cardTapTargets";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, OrchestrationV2TurnItem, ThreadId } from "@t3tools/contracts";
import { useAtomCommand } from "../../state/use-atom-command";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, CircleIcon, LoaderIcon, MessageSquareIcon, PauseIcon } from "lucide-react";
import * as Option from "effect/Option";
import type { ReactNode } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import ThreadGitActionsControl from "../GitActionsControl";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import {
  agentForThread,
  taskNumber,
  taskRouteParams,
  taskState,
  taskTitle,
  type VznAgent,
} from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { ReviewButton } from "./VznApprovals";
import { SectionTitle, TaskStateLabel, VznPage } from "./VznParts";

type Step = { readonly id: string; readonly text: string; readonly status: string };
type Event = {
  readonly id: string;
  readonly at: string;
  readonly who: VznAgent | "you" | undefined;
  readonly text: ReactNode;
  readonly to?: EnvironmentThreadShell;
};

const iso = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const firstLine = (text: string, max = 120) => {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function elapsed(from: string, to: string | undefined) {
  const ms = Math.max(0, (to ? Date.parse(to) : Date.now()) - Date.parse(from));
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function StepIcon({ status }: { readonly status: string }) {
  if (status === "completed") return <CheckIcon className="size-3.5 text-success" />;
  if (status === "running") return <LoaderIcon className="size-3.5 text-warning" />;
  return <CircleIcon className="size-3 text-muted-foreground" />;
}

export function VznTaskPage({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const { agents, threads, allThreads, projects } = useAgentWorkspace();
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn);
  const shell = allThreads.find(
    (thread) => thread.environmentId === environmentId && thread.id === threadId,
  );
  const projection = Option.getOrNull(useEnvironmentThread(environmentId, threadId).data);
  const owner = shell ? agentForThread(shell, agents) : undefined;
  const children = allThreads.filter(
    (thread) =>
      thread.environmentId === environmentId && thread.lineage.parentThreadId === threadId,
  );
  const childFor = (childId: ThreadId | null) =>
    childId === null ? undefined : children.find((child) => child.id === childId);

  if (!shell) {
    return (
      <VznPage title={gt("Task")}>
        <p className="text-muted-foreground text-sm">
          <T>This task is loading or no longer exists.</T>
        </p>
      </VznPage>
    );
  }

  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === shell.projectId,
  );
  const gitCwd = shell.worktreePath ?? project?.workspaceRoot ?? null;
  const items: ReadonlyArray<OrchestrationV2TurnItem> = projection?.turnItems ?? [];
  const plan = items.findLast((item) => item.type === "todo_list");
  const steps: ReadonlyArray<Step> = plan?.type === "todo_list" ? plan.steps : [];
  const result = items.findLast(
    (item) => item.type === "assistant_message" && !item.streaming && item.text.trim() !== "",
  );

  const hiddenTapIds = hiddenCardTapIds(projection?.visibleTurnItems ?? [], "web");
  const events: Event[] = [];
  for (const item of items) {
    const at = iso(item.startedAt ?? item.updatedAt);
    const base = { id: item.id, at, who: owner };
    switch (item.type) {
      case "user_message":
        if (hiddenTapIds.has(item.messageId)) break;
        events.push({ ...base, who: "you", text: firstLine(item.text) });
        break;
      case "subagent":
      case "thread_created": {
        const child = childFor(item.type === "subagent" ? item.childThreadId : item.targetThreadId);
        const to = child ? agentForThread(child, agents) : undefined;
        const what = child
          ? taskTitle(child)
          : item.type === "subagent"
            ? firstLine(item.prompt, 80)
            : "";
        events.push({
          ...base,
          text: to ? (
            <T>
              Handed <Var>{what}</Var> to <Var>{to.label}</Var>
            </T>
          ) : (
            <T>
              Started a helper for <Var>{what}</Var>
            </T>
          ),
          ...(child ? { to: child } : {}),
        });
        break;
      }
      case "web_search":
        events.push({
          ...base,
          text: (
            <T>
              Searched the web for <Var>{item.patterns?.join(", ") ?? ""}</Var>
            </T>
          ),
        });
        break;
      case "file_change":
        events.push({
          ...base,
          text: (
            <T>
              Changed <Var>{item.fileName}</Var>
            </T>
          ),
        });
        break;
      case "command_execution":
        events.push({
          ...base,
          text: (
            <T>
              Ran <Var>{firstLine(item.input, 80)}</Var>
            </T>
          ),
        });
        break;
      case "approval_request":
        events.push({ ...base, text: <T>Asked for your approval</T> });
        break;
      case "todo_list":
        events.push({ ...base, text: <T>Made a plan</T> });
        break;
      case "error":
        events.push({ ...base, text: <T>Got stuck</T> });
        break;
      default:
        break;
    }
  }

  const state = taskState(shell);
  const completedAt = shell.latestRun?.completedAt ?? undefined;
  const crew = new Set(
    children.map((child) => agentForThread(child, agents)?.name).filter(Boolean),
  );

  return (
    <VznPage
      title={taskTitle(shell)}
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="font-mono">
            {gt("TASK-{number}", { number: taskNumber(shell, threads) })}
          </span>
          <TaskStateLabel state={state} />
          {owner ? (
            <span className="inline-flex items-center gap-1.5">
              <AgentFace agent={owner} size={14} />
              {gt(
                "Orchestrated by {name} · {count, plural, one {# agent} other {# agents}} · {elapsed}",
                {
                  name: owner.label,
                  count: crew.size + 1,
                  elapsed: elapsed(shell.createdAt, state === "running" ? undefined : completedAt),
                },
              )}
            </span>
          ) : null}
        </span>
      }
      actions={
        <>
          {state === "needs-you" ? <ReviewButton thread={shell} /> : null}
          {state === "running" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void interrupt({ environmentId, input: { threadId } })}
            >
              <PauseIcon />
              <T>Pause</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, threadId))}
              />
            }
          >
            <MessageSquareIcon />
            <T>Open chat</T>
          </Button>
        </>
      }
    >
      <section className="grid gap-3">
        <SectionTitle>
          <T>Plan</T>
        </SectionTitle>
        {steps.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {state === "running" ? <T>Waiting for a plan…</T> : <T>No plan for this task.</T>}
          </p>
        ) : (
          <ol className="grid gap-1.5">
            {steps.map((step) => (
              <li key={step.id} className="flex items-center gap-2.5 text-sm">
                <StepIcon status={step.status} />
                <span className={cn(step.status === "completed" && "text-muted-foreground")}>
                  {step.text}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="grid gap-3">
        <SectionTitle>
          <T>Execution</T>
        </SectionTitle>
        <ol className="grid">
          {events.map((event) => (
            <li key={event.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm">
              <span className="w-16 shrink-0 text-muted-foreground text-xs tabular-nums">
                {event.at ? formatShortTimestamp(event.at, timestampFormat) : ""}
              </span>
              <span className="flex w-20 shrink-0 items-center gap-1.5 truncate text-muted-foreground">
                {event.who === "you" ? (
                  <T>You</T>
                ) : event.who ? (
                  <>
                    <AgentFace agent={event.who} size={16} />
                    {event.who.label}
                  </>
                ) : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{event.text}</span>
              {event.to && taskState(event.to) === "needs-you" ? (
                <ReviewButton thread={event.to} />
              ) : null}
              {event.to ? (
                <Link
                  to="/task/$taskEnvironmentId/$taskId"
                  params={taskRouteParams(event.to)}
                  className="shrink-0"
                >
                  <TaskStateLabel state={taskState(event.to)} />
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      </section>

      {result?.type === "assistant_message" && state !== "running" ? (
        <section className="grid gap-3">
          <SectionTitle>
            <T>Result</T>
          </SectionTitle>
          <ChatMarkdown text={result.text.trim()} cwd={undefined} environmentId={environmentId} />
        </section>
      ) : null}

      {gitCwd !== null && project?.repositoryIdentity ? (
        <section className="grid gap-3">
          <SectionTitle>
            <T>Branch and pull request</T>
          </SectionTitle>
          <div className="rounded-lg border p-2">
            <ThreadGitActionsControl
              gitCwd={gitCwd}
              name={project.title}
              activeThreadRef={scopeThreadRef(environmentId, threadId)}
            />
          </div>
        </section>
      ) : null}
    </VznPage>
  );
}
