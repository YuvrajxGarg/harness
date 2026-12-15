import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ThreadPendingApproval } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { approvalRevision } from "@t3tools/shared/approvalRevision";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, MessageCircleQuestionIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { useEnvironment } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { Button } from "../../ui/button";
import { taskTitle, type VznAgent } from "../agents";
import { ApprovalReview } from "./ApprovalReview";
import { ClosedRequestText } from "./ClosedRequestText";
import { useShownRequest } from "./useShownRequest";

interface CardProject {
  readonly title: string;
  readonly workspaceRoot: string;
}

/**
 * A thread that waits on the user. Approve belongs to the request on the card: when another takes
 * its place the card says what became of the first one, and the next is shown only when asked for.
 */
export function PhoneRequestCard({
  thread,
  agent,
  project,
  avatar,
  onDone,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
  readonly project: CardProject | undefined;
  readonly avatar: React.ReactNode;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const request = useShownRequest(thread);
  const { current, currentRevision, outcome } = request;
  const closed = outcome !== null;
  const open = () =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });

  return (
    <div
      className={cn(
        "min-w-0 rounded-2xl border p-3.5",
        closed ? "border-border/70 bg-card" : "border-warning/30 bg-warning/6",
      )}
    >
      <button type="button" onClick={open} className="flex w-full items-center gap-3 text-start">
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-base">{taskTitle(thread)}</span>
          <span className="flex items-center gap-1 truncate text-xs">
            {closed ? null : thread.hasPendingUserInput ? (
              <span className="flex items-center gap-1 text-warning">
                <MessageCircleQuestionIcon className="size-3.5 shrink-0" />
                <T>Has a question for you</T>
              </span>
            ) : (
              <span className="text-warning">
                <T>Needs your approval</T>
              </span>
            )}
            {project ? (
              <span className="truncate text-muted-foreground">
                {closed ? "" : "· "}
                {project.title}
              </span>
            ) : null}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/60" />
      </button>
      {outcome !== null ? (
        <div className="mt-3 grid gap-3" role="status">
          <p className="text-sm">
            <ClosedRequestText outcome={outcome} />
          </p>
          <Button
            size="lg"
            variant="outline"
            disabled={request.confirming}
            onClick={() => {
              if (!request.advance()) onDone();
            }}
          >
            {request.hasNext
              ? gt("Show the next request")
              : gt("OK", { $context: "button that closes a notice" })}
          </Button>
        </div>
      ) : current !== undefined ? (
        <ApprovalRequest
          key={currentRevision}
          thread={thread}
          approval={current}
          agent={agent}
          folder={thread.worktreePath ?? project?.workspaceRoot}
          onOpen={open}
          onAnswered={request.answered}
        />
      ) : (
        <div className="mt-3 flex">
          <Button size="lg" variant="outline" className="flex-1" onClick={open}>
            {thread.hasPendingUserInput ? <T>Answer</T> : <T>Review</T>}
          </Button>
        </div>
      )}
    </div>
  );
}

function ApprovalRequest({
  thread,
  approval,
  agent,
  folder,
  onOpen,
  onAnswered,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly approval: ThreadPendingApproval;
  readonly agent: VznAgent | undefined;
  readonly folder: string | undefined;
  readonly onOpen: () => void;
  readonly onAnswered: (decision: "accept" | "decline") => void;
}) {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const mayAnswer = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const environment = useEnvironment(thread.environmentId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: "accept" | "decline") => {
    setSending(true);
    setError(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        requestId: approval.requestId,
        decision,
        shownRevision: approvalRevision(approval),
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      onAnswered(decision);
      return;
    }
    const failure = squashAtomCommandFailure(result);
    setError(
      failure instanceof Error && failure.message !== ""
        ? failure.message
        : gt("VZN could not confirm your answer. Check the chat before you answer again."),
    );
  };

  return (
    <ApprovalReview
      approval={approval}
      agentName={agent?.label}
      folder={folder}
      connected={environment?.connection.phase === "connected"}
      mayAnswer={mayAnswer}
      sending={sending}
      error={error}
      openLabel={<T>Open chat</T>}
      deniedNote={<T>This phone is not allowed to answer requests.</T>}
      onOpen={onOpen}
      onDecide={(decision) => void decide(decision)}
    />
  );
}
