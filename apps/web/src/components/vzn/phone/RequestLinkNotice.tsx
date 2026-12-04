import { closedRequestOutcome } from "@t3tools/client-runtime/state/thread-requests";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T } from "gt-react";

import { useEnvironmentThread } from "../../../state/threads";
import { Button } from "../../ui/button";
import { ClosedRequestText } from "./ClosedRequestText";

/** Opened from an alert: says so when the request the alert was about is over. */
export function RequestLinkNotice({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const search = useLocation({ select: (location) => location.searchStr });
  const params = new URLSearchParams(search);
  const requestId = params.get("request");
  const threadId = params.get("requestThread");
  if (!requestId || !threadId) return null;
  return (
    <ClosedNotice
      environmentId={environmentId}
      threadId={ThreadId.make(threadId)}
      requestId={requestId}
    />
  );
}

function ClosedNotice({
  environmentId,
  threadId,
  requestId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
}) {
  const navigate = useNavigate();
  const { data, status } = useEnvironmentThread(environmentId, threadId);
  // A cached copy may be older than the request.
  if (status !== "live" || Option.isNone(data)) return null;
  const outcome = closedRequestOutcome(data.value.runtimeRequests, requestId);
  if (outcome === null) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-safe">
      <div
        role="status"
        className="pointer-events-auto mt-3 flex w-full max-w-md items-center gap-3 rounded-2xl border border-border bg-popover p-3 shadow-lg"
      >
        <p className="min-w-0 flex-1 text-sm">
          <ClosedRequestText outcome={outcome} />
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void navigate({ to: ".", search: {}, replace: true })}
        >
          <T context="button that closes a notice">OK</T>
        </Button>
      </div>
    </div>
  );
}
