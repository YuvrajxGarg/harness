import type { ActionsThreadMatch } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";

import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { AgentFace } from "../vzn/AgentFace";
import { crewHandoffFor, taskTitle } from "../vzn/agents";
import { useVznAgents } from "../vzn/useAgentWorkspace";
import type { PageRun, PageThread } from "./actions.logic";

export function ActionsThreadFace({
  thread,
  size,
}: {
  readonly thread: PageThread;
  readonly size: number;
}) {
  const { agents } = useVznAgents();
  const crew = crewHandoffFor(thread.title, agents);
  return crew === null ? (
    <MessageSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
  ) : (
    <AgentFace agent={crew.agent} size={size} />
  );
}

function ThreadMatchText({ match }: { readonly match: ActionsThreadMatch }) {
  switch (match.kind) {
    case "pull-request":
      return (
        <T>
          Linked to pull request #<Var>{match.number}</Var>
        </T>
      );
    case "commit":
      return (
        <T>
          Same commit as its pull request #<Var>{match.number}</Var>
        </T>
      );
    case "branch":
      return <T>Works on this branch</T>;
  }
}

/** Every thread VZN knows for the run, with how it knows. */
export function ActionsRunThreads({ run }: { readonly run: PageRun }) {
  const gt = useGT();
  const navigate = useNavigate();
  if (run.threads.length === 0) {
    return (
      <p className="rounded-lg bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground">
        <T>VZN knows no thread for this run.</T>
      </p>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={gt("Threads of this run")}>
      {run.threads.map((thread) => (
        <li
          key={`${thread.environmentId}:${thread.threadId}`}
          className="flex min-w-0 items-center gap-3 rounded-lg bg-muted/50 px-3 py-2"
        >
          <ActionsThreadFace thread={thread} size={24} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{taskTitle(thread)}</p>
            <p className="truncate text-xs text-muted-foreground">
              <ThreadMatchText match={thread.match} />
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            aria-label={gt("Open thread {title}", { title: taskTitle(thread) })}
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(thread),
              })
            }
          >
            <T>Open thread</T>
          </Button>
        </li>
      ))}
    </ul>
  );
}
