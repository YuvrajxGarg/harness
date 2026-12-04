import type { AgentGuardInputs, AgentPauseReason } from "@t3tools/contracts";
import { MAX_STAY_AWAKE_MINUTES } from "@t3tools/contracts";
import { msg } from "gt-react";

/** What the phone and the menu bar show about the computer, worked out in one place. */

export type HealthTone = "plain" | "warning" | "bad";

export interface HealthTile {
  readonly key: "battery" | "heat" | "lid" | "network";
  /** A number such as "82%" as it is, or a message to translate. */
  readonly value: string;
  readonly label: string;
  readonly tone: HealthTone;
}

const unknown = msg("Unknown", { $context: "a computer reading that is not available" });

const HEAT = {
  nominal: { value: msg("Cool", { $context: "computer temperature" }), tone: "plain" },
  fair: { value: msg("Warm", { $context: "computer temperature" }), tone: "plain" },
  serious: { value: msg("Hot", { $context: "computer temperature" }), tone: "warning" },
  critical: { value: msg("Very hot", { $context: "computer temperature" }), tone: "bad" },
  unknown: { value: unknown, tone: "plain" },
} as const;

export function healthTiles(inputs: AgentGuardInputs): ReadonlyArray<HealthTile> {
  const onBattery = inputs.onBattery === "true";
  const percent = inputs.batteryPercent;
  const heat = HEAT[inputs.thermalState];
  return [
    {
      key: "battery",
      value: percent === null ? unknown : `${percent}%`,
      label: onBattery
        ? msg("On battery")
        : inputs.onBattery === "false"
          ? msg("On charger")
          : msg("Battery"),
      tone: onBattery && percent !== null && percent <= 25 ? "warning" : "plain",
    },
    { key: "heat", value: heat.value, label: msg("Heat"), tone: heat.tone },
    {
      key: "lid",
      value:
        inputs.lidClosed === "true"
          ? msg("Closed", { $context: "laptop lid" })
          : inputs.lidClosed === "false"
            ? msg("Open", { $context: "laptop lid" })
            : unknown,
      label: msg("Lid", { $context: "laptop lid" }),
      tone: "plain",
    },
    {
      key: "network",
      value:
        inputs.online === "true"
          ? msg("Online")
          : inputs.online === "false"
            ? msg("Offline")
            : unknown,
      label: msg("Network"),
      tone: inputs.online === "false" ? "warning" : "plain",
    },
  ];
}

/** Whole minutes from `now` to the next 07:00, or null when that is past the time limit. */
export function minutesUntilSeven(now: Date): number | null {
  const seven = new Date(now);
  seven.setHours(7, 0, 0, 0);
  if (seven <= now) seven.setDate(seven.getDate() + 1);
  const minutes = Math.ceil((seven.getTime() - now.getTime()) / 60_000);
  return minutes <= MAX_STAY_AWAKE_MINUTES ? minutes : null;
}

/** The typed "stay awake" time, or null unless it is a whole number of minutes within the limit. */
export function parseStayAwakeMinutes(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const minutes = Number(text.trim());
  return minutes >= 1 && minutes <= MAX_STAY_AWAKE_MINUTES ? minutes : null;
}

export const PAUSE_REASON_TEXT: Record<AgentPauseReason, string> = {
  manual: msg("Paused by you"),
  battery: msg("Paused, low battery"),
  heat: msg("Paused, the computer is hot"),
  network: msg("Paused, no network"),
};
