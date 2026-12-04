import type { ClosedRequestOutcome } from "@t3tools/client-runtime/state/thread-requests";
import { T } from "gt-react";

/** What became of a request that can no longer be answered here. */
export function ClosedRequestText({
  outcome,
}: {
  readonly outcome: ClosedRequestOutcome | "changed" | "you-approved" | "you-denied";
}) {
  switch (outcome) {
    case "you-approved":
      return <T>You approved this once.</T>;
    case "you-denied":
      return <T>You denied this.</T>;
    case "approved":
      return <T>This was already approved somewhere else. Nothing left to do here.</T>;
    case "denied":
      return <T>This was already denied somewhere else. Nothing left to do here.</T>;
    case "answered":
      return <T>This was already answered. Nothing left to do here.</T>;
    case "expired":
      return <T>This request expired. Nothing was approved.</T>;
    case "changed":
      return <T>This request changed after you saw it. Nothing was approved.</T>;
    case "gone":
      return <T>This request is no longer open.</T>;
  }
}
