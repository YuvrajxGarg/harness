import * as Schema from "effect/Schema";

import { RunId, ThreadId } from "./baseSchemas.ts";
import { BackgroundBooleanState, HostPowerThermalState } from "./background.ts";

/** Why agents were paused: by a person, or by one of the host guards. */
export const AgentPauseReason = Schema.Literals(["manual", "battery", "heat", "network"]);
export type AgentPauseReason = typeof AgentPauseReason.Type;

export const AgentGuardEventType = Schema.Literals([
  /** A guard's condition started; with the lid open it only tells. */
  "guard-tripped",
  /** A guard's condition ended. */
  "guard-cleared",
  "paused",
  "pause-failed",
  "resumed",
  /** Resume could not continue the run by itself; the thread needs a message. */
  "resume-needs-you",
  "resume-failed",
  /** The guard wants the keep-awake hold let go, so the Mac may sleep. */
  "release-hold",
  /** The guard wants the Mac asleep now; acted on once the battery helper exists. */
  "sleep-requested",
]);
export type AgentGuardEventType = typeof AgentGuardEventType.Type;

export const AgentGuardEvent = Schema.Struct({
  id: Schema.String,
  at: Schema.DateTimeUtc,
  type: AgentGuardEventType,
  reason: AgentPauseReason,
  threadId: Schema.NullOr(ThreadId),
  /** Plain text for the event log, e.g. "Battery at 25%". */
  detail: Schema.String,
});
export type AgentGuardEvent = typeof AgentGuardEvent.Type;

export const AgentGuardInputs = Schema.Struct({
  batteryPercent: Schema.NullOr(Schema.Number),
  onBattery: BackgroundBooleanState,
  lidClosed: BackgroundBooleanState,
  thermalState: HostPowerThermalState,
  online: BackgroundBooleanState,
});
export type AgentGuardInputs = typeof AgentGuardInputs.Type;

export const AgentPausedThread = Schema.Struct({
  threadId: ThreadId,
  /** The run VZN stopped; resume continues only this run, so a person's own Stop is kept. */
  runId: RunId,
  reason: AgentPauseReason,
  pausedAt: Schema.DateTimeUtc,
});
export type AgentPausedThread = typeof AgentPausedThread.Type;

export const AgentGuardSnapshot = Schema.Struct({
  inputs: AgentGuardInputs,
  /** Guards whose condition holds now, oldest first. */
  activeGuards: Schema.Array(
    Schema.Struct({ reason: AgentPauseReason, since: Schema.DateTimeUtc }),
  ),
  /** Every agent is paused for these reasons; empty when not paused as a whole. */
  pausedAllReasons: Schema.Array(AgentPauseReason),
  pausedThreads: Schema.Array(AgentPausedThread),
  /** Newest last, bounded. */
  events: Schema.Array(AgentGuardEvent),
});
export type AgentGuardSnapshot = typeof AgentGuardSnapshot.Type;

/** Omit `threadId` to pause or resume every agent. Nothing here changes a setting. */
export const AgentPauseInput = Schema.Struct({
  threadId: Schema.optionalKey(ThreadId),
});
export type AgentPauseInput = typeof AgentPauseInput.Type;

export const AgentPauseResult = Schema.Struct({
  /** Threads the call paused or resumed. */
  threadIds: Schema.Array(ThreadId),
  snapshot: AgentGuardSnapshot,
});
export type AgentPauseResult = typeof AgentPauseResult.Type;
