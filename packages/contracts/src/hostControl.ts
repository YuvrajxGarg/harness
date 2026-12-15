import * as Schema from "effect/Schema";

import { AgentGuardInputs, AgentPauseReason } from "./agentGuards.ts";
import { ThreadId } from "./baseSchemas.ts";

/** The longest "stay awake" a person can ask for, in minutes: the 8-hour limit. */
export const MAX_STAY_AWAKE_MINUTES = 8 * 60;

/** The computer's health and its hold on sleep, for the phone and the menu bar. */
export const HostControlStatus = Schema.Struct({
  inputs: AgentGuardInputs,
  /** The master switch. Off: VZN never holds the computer awake. Only that computer's app sets it. */
  keepAwakeEnabled: Schema.Boolean,
  /** The "Keep awake while agents work" setting, which applies while the master switch is on. */
  holdsWhileAgentsWork: Schema.Boolean,
  /** A person's "stay awake" that has not run out yet. */
  stayAwakeUntil: Schema.NullOr(Schema.DateTimeUtc),
  /** A heat or battery guard that holds now with the lid closed; it wins over "stay awake". */
  stayAwakeBlockedBy: Schema.NullOr(AgentPauseReason),
  canSleepNow: Schema.Boolean,
  /** The last "sleep now" was refused by the computer. */
  sleepFailed: Schema.Boolean,
});
export type HostControlStatus = typeof HostControlStatus.Type;

/** `null` goes back to staying awake only while agents work. */
export const HostStayAwakeInput = Schema.Struct({
  minutes: Schema.NullOr(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_STAY_AWAKE_MINUTES })),
  ),
});
export type HostStayAwakeInput = typeof HostStayAwakeInput.Type;

export const HostKeepAwakeInput = Schema.Struct({ enabled: Schema.Boolean });
export type HostKeepAwakeInput = typeof HostKeepAwakeInput.Type;

export const HostSleepResult = Schema.Struct({
  /** False where VZN cannot put the computer to sleep. */
  accepted: Schema.Boolean,
  /** Agents paused before sleeping; they stay paused until someone resumes them. */
  pausedThreadIds: Schema.Array(ThreadId),
});
export type HostSleepResult = typeof HostSleepResult.Type;
