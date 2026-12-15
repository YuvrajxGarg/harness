import {
  approvalTextParts,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { ApprovalTextParts } from "../../chat/ApprovalText";
import { PushHooksApprovalDetails } from "../../chat/PushHooksApprovalDetails";
import { Button } from "../../ui/button";
import { useSettled } from "./useSettled";

/**
 * One approval request and its answer buttons, for the phone and the Mac menu bar. Approve is
 * offered only for text that is all there, and only once all of it is on screen and still.
 */
export function ApprovalReview({
  approval,
  agentName,
  folder,
  connected,
  mayAnswer,
  sending,
  error,
  openLabel,
  deniedNote,
  onOpen,
  onDecide,
}: {
  readonly approval: ThreadPendingApproval;
  readonly agentName: string | undefined;
  readonly folder: string | undefined;
  readonly connected: boolean;
  readonly mayAnswer: boolean;
  readonly sending: boolean;
  readonly error: string | null;
  /** The button that stands in for Approve when the request cannot be read here. */
  readonly openLabel: React.ReactNode;
  /** Said under the buttons when this screen may not answer. */
  readonly deniedNote?: React.ReactNode;
  readonly onOpen: () => void;
  readonly onDecide: (decision: "accept" | "decline") => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
  const decide = (decision: "accept" | "decline") => {
    if (checkStill()) onDecide(decision);
  };

  return (
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
      <p className="font-medium text-sm">
        {approval.pushHooks
          ? m(PUSH_HOOKS_APPROVAL_QUESTION)
          : requestQuestion(gt, approval.requestKind, agentName)}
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
            onClick={() => decide("decline")}
          >
            <T>Deny</T>
          </Button>
        ) : null}
        {readable && offers("accept") ? (
          <Button
            size="lg"
            className="flex-1"
            disabled={!canAnswer || !visible}
            onClick={() => decide("accept")}
          >
            <T>Approve once</T>
          </Button>
        ) : (
          <Button size="lg" variant="outline" className="flex-1" onClick={onOpen}>
            {openLabel}
          </Button>
        )}
      </div>
      {mayAnswer || deniedNote === undefined ? null : (
        <p className="text-muted-foreground text-xs">{deniedNote}</p>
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
