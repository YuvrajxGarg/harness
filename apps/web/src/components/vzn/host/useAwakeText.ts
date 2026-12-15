import type { HostControlStatus } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react";

const clockTime = (millis: number) =>
  new Date(millis).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** One line on whether VZN is holding the computer awake, and why not when it cannot. */
export function useAwakeText() {
  const gt = useGT();
  return (status: HostControlStatus): string => {
    if (status.sleepFailed) return gt("The computer did not go to sleep.");
    if (!status.keepAwakeEnabled) return gt("Keeping awake is switched off on the computer.");
    if (status.stayAwakeBlockedBy === "heat") {
      return gt("Stay awake is off while the computer is hot.");
    }
    if (status.stayAwakeBlockedBy === "battery") {
      return gt("Stay awake is off while the battery is low.");
    }
    if (status.stayAwakeUntil !== null) {
      return gt("Staying awake until {time}", {
        time: clockTime(DateTime.toEpochMillis(status.stayAwakeUntil)),
      });
    }
    return status.holdsWhileAgentsWork
      ? gt("Stays awake while agents work")
      : gt("Sleeps as usual");
  };
}
