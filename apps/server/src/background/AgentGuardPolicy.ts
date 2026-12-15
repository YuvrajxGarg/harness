import type { AgentGuardInputs, AgentPauseReason } from "@t3tools/contracts";

/**
 * The host guards as a pure state machine: inputs and a time in, actions out. Limits are fixed
 * here, not settings, so no client (a paired phone included) can loosen them.
 */
const AGENT_GUARD_LIMITS = {
  /** Agents pause at or below this while on battery. */
  batteryFloorPercent: 25,
  /** Plugged in and this far above the floor resumes them. */
  batteryResumeMarginPercent: 5,
  /** The Mac should sleep at once; acted on by the battery helper, which comes later. */
  batteryHardFloorPercent: 7,
  hotForMs: 60_000,
  coolForMs: 5 * 60_000,
  /** Still hot this long after pausing: let the Mac sleep. */
  stillHotReleaseMs: 30 * 60_000,
  maxHeatAutoResumes: 2,
  /** The auto-resume cap counts within one night. */
  heatResumeWindowMs: 12 * 60 * 60_000,
  noHeatDataMs: 60_000,
  offlineForMs: 2 * 60_000,
  offlineReleaseMs: 30 * 60_000,
  onlineForMs: 60_000,
} as const;

export type GuardReason = Exclude<AgentPauseReason, "manual">;

export type AgentGuardAction =
  /** The condition started; `pause` is false with the lid open, where guards only tell. */
  | {
      readonly type: "trip";
      readonly reason: GuardReason;
      readonly pause: boolean;
      readonly detail: string;
    }
  /** The condition ended; `resume` is false when a person must resume. */
  | {
      readonly type: "clear";
      readonly reason: GuardReason;
      readonly resume: boolean;
      readonly detail: string;
    }
  | { readonly type: "release-hold"; readonly reason: GuardReason; readonly detail: string }
  | { readonly type: "sleep-requested"; readonly reason: GuardReason; readonly detail: string };

interface GuardTrack {
  /** The condition holds; acted on once, by a pause or a tell. */
  readonly tripped: boolean;
  /** This trip paused agents (lid closed), rather than only telling. */
  readonly paused: boolean;
  readonly trippedAt: number | null;
}

const idle: GuardTrack = { tripped: false, paused: false, trippedAt: null };

export interface AgentGuardState {
  readonly battery: GuardTrack & { readonly hardFloorRequested: boolean };
  readonly heat: GuardTrack & {
    readonly hotSince: number | null;
    readonly coolSince: number | null;
    readonly unknownSince: number | null;
    readonly autoResumes: number;
    readonly windowStart: number | null;
    readonly released: boolean;
    readonly noDataReleased: boolean;
    readonly criticalRequested: boolean;
  };
  readonly network: GuardTrack & {
    readonly offlineSince: number | null;
    readonly onlineSince: number | null;
    readonly released: boolean;
  };
}

export const initialAgentGuardState: AgentGuardState = {
  battery: { ...idle, hardFloorRequested: false },
  heat: {
    ...idle,
    hotSince: null,
    coolSince: null,
    unknownSince: null,
    autoResumes: 0,
    windowStart: null,
    released: false,
    noDataReleased: false,
    criticalRequested: false,
  },
  network: { ...idle, offlineSince: null, onlineSince: null, released: false },
};

const L = AGENT_GUARD_LIMITS;

/** Advances the guards to `now` (epoch ms) with the latest inputs. */
export function stepAgentGuards(
  state: AgentGuardState,
  inputs: AgentGuardInputs,
  now: number,
): { readonly state: AgentGuardState; readonly actions: ReadonlyArray<AgentGuardAction> } {
  const actions: AgentGuardAction[] = [];
  const away = inputs.lidClosed === "true";
  const battery = stepBattery(state.battery, inputs, away, actions);
  const heat = stepHeat(state.heat, inputs, away, now, actions);
  const network = stepNetwork(state.network, inputs, away, now, actions);
  return { state: { battery, heat, network }, actions };
}

/** Escalates a tell-only trip to a pause when the lid closes while its condition still holds. */
function escalate<T extends GuardTrack>(
  track: T,
  away: boolean,
  reason: GuardReason,
  detail: string,
  actions: AgentGuardAction[],
): T {
  if (!track.tripped || track.paused || !away) return track;
  actions.push({ type: "trip", reason, pause: true, detail });
  return { ...track, paused: true };
}

function stepBattery(
  track: AgentGuardState["battery"],
  inputs: AgentGuardInputs,
  away: boolean,
  actions: AgentGuardAction[],
): AgentGuardState["battery"] {
  const percent = inputs.batteryPercent;
  const discharging = inputs.onBattery === "true" && percent !== null;
  const low = discharging && percent <= L.batteryFloorPercent;
  const label = percent === null ? "Battery low" : `Battery at ${Math.round(percent)}%`;
  let next = track;
  if (!next.tripped && low) {
    actions.push({ type: "trip", reason: "battery", pause: away, detail: label });
    next = { ...next, tripped: true, paused: away, trippedAt: 0 };
  } else {
    next = escalate(next, away, "battery", label, actions);
  }
  const hardLow = discharging && percent <= L.batteryHardFloorPercent;
  if (hardLow && !next.hardFloorRequested) {
    if (away) {
      actions.push({
        type: "sleep-requested",
        reason: "battery",
        detail: `${label}: the Mac should sleep now`,
      });
      next = { ...next, hardFloorRequested: true };
    }
  } else if (!hardLow && next.hardFloorRequested && inputs.onBattery === "false") {
    next = { ...next, hardFloorRequested: false };
  }
  const recovered =
    inputs.onBattery === "false" &&
    percent !== null &&
    percent >= L.batteryFloorPercent + L.batteryResumeMarginPercent;
  if (next.tripped && recovered) {
    actions.push({
      type: "clear",
      reason: "battery",
      resume: next.paused,
      detail: `Charging, battery at ${Math.round(percent)}%`,
    });
    next = { ...next, tripped: false, paused: false, trippedAt: null };
  }
  return next;
}

function stepHeat(
  track: AgentGuardState["heat"],
  inputs: AgentGuardInputs,
  away: boolean,
  now: number,
  actions: AgentGuardAction[],
): AgentGuardState["heat"] {
  const thermal = inputs.thermalState;
  const hot = thermal === "serious" || thermal === "critical";
  const cool = thermal === "nominal" || thermal === "fair";
  const unknown = thermal === "unknown";
  let next = {
    ...track,
    hotSince: hot ? (track.hotSince ?? now) : null,
    coolSince: cool ? (track.coolSince ?? now) : null,
    unknownSince: unknown ? (track.unknownSince ?? now) : null,
  };
  if (next.windowStart !== null && now - next.windowStart >= L.heatResumeWindowMs) {
    next = { ...next, windowStart: null, autoResumes: 0 };
  }

  if (thermal === "critical" && away && !next.criticalRequested) {
    actions.push({
      type: "sleep-requested",
      reason: "heat",
      detail: "Mac is critically hot: it should sleep now",
    });
    next = { ...next, criticalRequested: true };
  } else if (thermal !== "critical") {
    next = { ...next, criticalRequested: false };
  }

  const hotLongEnough =
    next.hotSince !== null && (thermal === "critical" || now - next.hotSince >= L.hotForMs);
  if (!next.tripped && hotLongEnough) {
    actions.push({ type: "trip", reason: "heat", pause: away, detail: "Mac is hot" });
    next = {
      ...next,
      tripped: true,
      paused: away,
      trippedAt: now,
      released: false,
      windowStart: next.windowStart ?? now,
    };
  } else {
    const before = next.paused;
    next = escalate(next, away, "heat", "Mac is hot", actions);
    if (!before && next.paused) next = { ...next, trippedAt: now };
  }

  if (
    next.tripped &&
    next.paused &&
    !next.released &&
    hot &&
    next.trippedAt !== null &&
    now - next.trippedAt >= L.stillHotReleaseMs
  ) {
    actions.push({
      type: "release-hold",
      reason: "heat",
      detail: "Still hot after 30 minutes: the Mac may sleep",
    });
    next = { ...next, released: true };
  }

  if (next.tripped && next.coolSince !== null && now - next.coolSince >= L.coolForMs) {
    const canAutoResume = next.paused && next.autoResumes < L.maxHeatAutoResumes;
    actions.push({
      type: "clear",
      reason: "heat",
      resume: canAutoResume,
      detail: canAutoResume
        ? "Cool for 5 minutes"
        : next.paused
          ? "Cool for 5 minutes, but heat paused agents twice tonight: resume by hand"
          : "Cool for 5 minutes",
    });
    next = {
      ...next,
      tripped: false,
      paused: false,
      trippedAt: null,
      autoResumes: next.autoResumes + (canAutoResume ? 1 : 0),
    };
  }

  // Without heat data a closed Mac must not be held awake.
  if (
    away &&
    next.unknownSince !== null &&
    now - next.unknownSince >= L.noHeatDataMs &&
    !next.noDataReleased
  ) {
    actions.push({
      type: "release-hold",
      reason: "heat",
      detail: "No heat reading for a minute: the Mac may sleep",
    });
    next = { ...next, noDataReleased: true };
  } else if (!unknown) {
    next = { ...next, noDataReleased: false };
  }
  return next;
}

function stepNetwork(
  track: AgentGuardState["network"],
  inputs: AgentGuardInputs,
  away: boolean,
  now: number,
  actions: AgentGuardAction[],
): AgentGuardState["network"] {
  const offline = inputs.online === "false";
  const online = inputs.online === "true";
  let next = {
    ...track,
    offlineSince: offline ? (track.offlineSince ?? now) : null,
    onlineSince: online ? (track.onlineSince ?? now) : null,
  };
  if (!next.tripped && next.offlineSince !== null && now - next.offlineSince >= L.offlineForMs) {
    actions.push({ type: "trip", reason: "network", pause: away, detail: "Wi-Fi lost" });
    next = { ...next, tripped: true, paused: away, trippedAt: now, released: false };
  } else {
    next = escalate(next, away, "network", "Wi-Fi lost", actions);
  }
  if (
    next.tripped &&
    next.paused &&
    !next.released &&
    next.offlineSince !== null &&
    now - next.offlineSince >= L.offlineReleaseMs
  ) {
    actions.push({
      type: "release-hold",
      reason: "network",
      detail: "Offline for 30 minutes: the Mac may sleep",
    });
    next = { ...next, released: true };
  }
  if (next.tripped && next.onlineSince !== null && now - next.onlineSince >= L.onlineForMs) {
    actions.push({ type: "clear", reason: "network", resume: next.paused, detail: "Wi-Fi back" });
    next = { ...next, tripped: false, paused: false, trippedAt: null, released: false };
  }
  return next;
}

/**
 * A person resumed while guards still hold: the current trips stay quiet until they clear and
 * trip again, so the guard does not pause straight back.
 */
export function acknowledgeAgentGuards(state: AgentGuardState): AgentGuardState {
  return {
    battery: { ...state.battery, paused: state.battery.tripped },
    heat: { ...state.heat, paused: state.heat.tripped },
    network: { ...state.network, paused: state.network.tripped },
  };
}
