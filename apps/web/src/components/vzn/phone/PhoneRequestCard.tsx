import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  approvalTextParts,
  closedRequestOutcome,
  type ClosedRequestOutcome,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { approvalRevision } from "@t3tools/shared/approvalRevision";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, MessageCircleQuestionIcon } from "lucide-react";
import { useRef, useState } from "react";

import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { useEnvironment } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import {
  environmentThreadDetails,
  threadEnvironment,
  useEnvironmentThread,
} from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { ApprovalTextParts } from "../../chat/ApprovalText";
import { PushHooksApprovalDetails } from "../../chat/PushHooksApprovalDetails";
import { Button } from "../../ui/button";
import { taskTitle, type VznAgent } from "../agents";
import { ClosedRequestText } from "./ClosedRequestText";
import { useSettled } from "./useSettled";

interface CardProject {
  readonly title: string;
  readonly workspaceRoot: string;
}

type Outcome = ClosedRequestOutcome | "changed" | "you-approved" | "you-denied";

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
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const { data } = useEnvironmentThread(thread.environmentId, thread.id);
  const current = pending?.approvals.find((request) => request.responseCapability === "live");
  const currentRevision = current === undefined ? null : approvalRevision(current);
  const [shown, setShown] = useState<{
    readonly requestId: string;
    readonly revision: string;
  } | null>(null);
  const [own, setOwn] = useState<"you-approved" | "you-denied" | null>(null);
  if (shown === null && current !== undefined && currentRevision !== null) {
    setShown({ requestId: current.requestId, revision: currentRevision });
  }
  const open = () =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });

  const waiting = thread.hasPendingApprovals || thread.hasPendingUserInput;
  const replaced = shown !== null && pending !== null && currentRevision !== shown.revision;
  const closed = own !== null || !waiting || replaced;
  const next = replaced && current !== undefined && currentRevision !== null ? current : null;
  const outcome = (): Outcome => {
    if (own !== null) return own;
    const requests = Option.getOrNull(data)?.runtimeRequests ?? [];
    return (
      closedRequestOutcome(requests, shown?.requestId ?? "") ??
      (next !== null && next.requestId === shown?.requestId ? "changed" : "gone")
    );
  };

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
      {closed ? (
        <div className="mt-3 grid gap-3" role="status">
          <p className="text-sm">
            <ClosedRequestText outcome={outcome()} />
          </p>
          <Button
            size="lg"
            variant="outline"
            // The computer has the answer, but this phone has not yet heard that the request closed.
            disabled={own !== null && waiting && currentRevision === shown?.revision}
            onClick={() => {
              setOwn(null);
              setShown(
                next === null
                  ? null
                  : { requestId: next.requestId, revision: approvalRevision(next) },
              );
              if (next === null) onDone();
            }}
          >
            {next !== null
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
          onAnswered={(decision) => setOwn(decision === "accept" ? "you-approved" : "you-denied")}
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
  const m = useMessages();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const mayAnswer = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const environment = useEnvironment(thread.environmentId);
  const connected = environment?.connection.phase === "connected";
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  const offers = (decision: "accept" | "decline") =>
    approval.options === undefined ||
    approval.options.some((option) => option.decision === decision);
  const warning = approval.options?.find((option) => option.decision === "accept")?.warning;
  const { pushHooks } = approval;
  const text = approval.detail ?? "";
  const isCut = (value: string) => approvalTextParts(value).hiddenLength > 0;
  const tooLong = pushHooks
    ? pushHooksApprovalRows(pushHooks, m).some((row) => isCut(row.code) || isCut(row.name ?? ""))
    : isCut(text);
  const missing = !pushHooks && text.trim() === "";
  const summaryOnly = !pushHooks && approval.detailIsComplete !== true;
  const readable = !missing && !tooLong && !summaryOnly;
  const buttons = useRef<HTMLDivElement>(null);
  const { settled, checkStill } = useSettled(buttons);
  const canAnswer = mayAnswer && connected && !sending && settled;

  const decide = async (decision: "accept" | "decline") => {
    if (!checkStill()) return;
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
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
      <p className="font-medium text-sm">
        {approval.pushHooks
          ? m(PUSH_HOOKS_APPROVAL_QUESTION)
          : requestQuestion(gt, approval.requestKind, agent?.label)}
      </p>
      {missing ? (
        <p className="text-sm text-warning-foreground">
          <T>VZN was not told the details. Open the chat to review it.</T>
        </p>
      ) : tooLong ? (
        <p className="text-sm text-warning-foreground">
          <T>This is too long to show here in full. Open the chat to review it.</T>
        </p>
      ) : (
        <FullText onVisible={setVisible}>
          {pushHooks ? (
            <PushHooksApprovalDetails pushHooks={pushHooks} />
          ) : (
            <ApprovalTextParts parts={approvalTextParts(text).parts} />
          )}
        </FullText>
      )}
      {summaryOnly && !missing ? (
        <p className="text-sm text-warning-foreground">
          <T>This is only a summary. Open the chat to review all of it.</T>
        </p>
      ) : null}
      <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        {approval.appName ? <Row label={gt("App")}>{approval.appName}</Row> : null}
        {approval.reason ? <Row label={gt("Why")}>{approval.reason}</Row> : null}
        {folder ? (
          <Row label={gt("Chat folder")}>
            <code className="font-mono">{folder}</code>
          </Row>
        ) : null}
        <Row label={gt("Asked")}>
          {new Date(approval.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </Row>
      </dl>
      {warning ? <p className="text-warning-foreground text-xs">{warning}</p> : null}
      {approval.fullAccessOverride ? (
        <p className="text-muted-foreground text-xs">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
        </p>
      ) : null}
      {connected ? null : (
        <p className="text-sm text-warning-foreground" role="status">
          <T>You are offline, so you can’t answer. VZN never sends an answer later by itself.</T>
        </p>
      )}
      {error !== null ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <div ref={buttons} className="flex gap-2">
        {offers("decline") ? (
          <Button
            size="lg"
            variant="outline"
            className="flex-1"
            disabled={!canAnswer}
            onClick={() => void decide("decline")}
          >
            <T>Deny</T>
          </Button>
        ) : null}
        {readable && offers("accept") ? (
          <Button
            size="lg"
            className="flex-1"
            disabled={!canAnswer || !visible}
            onClick={() => void decide("accept")}
          >
            <T>Approve once</T>
          </Button>
        ) : (
          <Button size="lg" variant="outline" className="flex-1" onClick={onOpen}>
            <T>Open chat</T>
          </Button>
        )}
      </div>
      {mayAnswer ? null : (
        <p className="text-muted-foreground text-xs">
          <T>This phone is not allowed to answer requests.</T>
        </p>
      )}
    </div>
  );
}

function requestQuestion(
  gt: ReturnType<typeof useGT>,
  kind: ThreadPendingApproval["requestKind"],
  agent: string | undefined,
) {
  const name = agent ?? gt("The agent");
  switch (kind) {
    case "command":
      return gt("{name} wants to run this", { name });
    case "file-change":
      return gt("{name} wants to change this", { name });
    case "file-read":
      return gt("{name} wants to read this", { name });
    case "permission":
    case "mcp-elicitation":
      return gt("{name} asks for this access", { name });
  }
}

function Row({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

/** The whole text. A long one starts short and says so; `onVisible` is true once none is hidden. */
function FullText({
  children,
  onVisible,
}: {
  readonly children: React.ReactNode;
  readonly onVisible: (visible: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const watch = (box: HTMLElement | null) => {
    if (!box) return;
    const measure = () => {
      const hidden =
        box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
      setClipped(hidden);
      onVisible(!hidden);
    };
    measure();
    return observeResize(box, measure);
  };
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <div
        ref={watch}
        data-phone-request-text
        className={cn(
          "block min-w-0 rounded-lg bg-muted/60 p-3 font-mono text-sm leading-5 whitespace-pre-wrap select-text! wrap-anywhere",
          expanded ? "overflow-visible" : "max-h-32 overflow-hidden",
        )}
      >
        {children}
      </div>
      {clipped && !expanded ? (
        <Button size="sm" variant="outline" onClick={() => setExpanded(true)}>
          <T>Show all of it to approve</T>
        </Button>
      ) : null}
    </div>
  );
}
