import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  closedRequestOutcome,
  type ClosedRequestOutcome,
} from "@t3tools/client-runtime/state/thread-requests";
import { approvalRevision } from "@t3tools/shared/approvalRevision";
import * as Option from "effect/Option";
import { useState } from "react";

import { environmentThreadDetails, useEnvironmentThread } from "../../../state/threads";

export type RequestOutcome = ClosedRequestOutcome | "changed" | "you-approved" | "you-denied";

/**
 * The one request a card shows for a waiting thread. Approve belongs to that request: when another
 * takes its place the card says what became of the first one, and the next is shown only when asked.
 */
export function useShownRequest(thread: EnvironmentThreadShell) {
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

  const waiting = thread.hasPendingApprovals || thread.hasPendingUserInput;
  const replaced = shown !== null && pending !== null && currentRevision !== shown.revision;
  const closed = own !== null || !waiting || replaced;
  const next = replaced && current !== undefined && currentRevision !== null ? current : null;
  const outcome: RequestOutcome | null = !closed
    ? null
    : (own ??
      closedRequestOutcome(Option.getOrNull(data)?.runtimeRequests ?? [], shown?.requestId ?? "") ??
      (next !== null && next.requestId === shown?.requestId ? "changed" : "gone"));

  return {
    /** The live approval to answer; undefined for a question, or before it has loaded. */
    current,
    currentRevision,
    /** Set once the shown request can no longer be answered. */
    outcome,
    hasNext: next !== null,
    /** The computer has the answer, but this screen has not yet heard that the request closed. */
    confirming: own !== null && waiting && currentRevision === shown?.revision,
    answered: (decision: "accept" | "decline") =>
      setOwn(decision === "accept" ? "you-approved" : "you-denied"),
    /** Leaves a closed request. False when there is no next one, so the card is done with. */
    advance: () => {
      setOwn(null);
      setShown(
        next === null ? null : { requestId: next.requestId, revision: approvalRevision(next) },
      );
      return next !== null;
    },
  };
}
