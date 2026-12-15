import {
  AgentGuardEvent,
  AgentPauseReason,
  AgentPausedThread,
  type AgentGuardEventType,
  type AgentGuardInputs,
  type AgentGuardSnapshot,
  type AgentPauseInput,
  type AgentPauseResult,
  type ThreadId,
} from "@t3tools/contracts";
import { lidClosedPreview } from "@t3tools/shared/lidClosedPreview";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as AgentControl from "./AgentControl.ts";
import * as AgentGuardInputsModule from "./AgentGuardInputs.ts";
import {
  acknowledgeAgentGuards,
  initialAgentGuardState,
  stepAgentGuards,
  type AgentGuardAction,
  type AgentGuardState,
  type GuardReason,
} from "./AgentGuardPolicy.ts";

/** A request for the keep-awake hold or the battery helper, which act on it in later work. */
export interface AgentGuardHostRequest {
  readonly type: "release-hold" | "sleep";
  readonly reason: GuardReason;
  readonly detail: string;
}

export class AgentGuards extends Context.Service<
  AgentGuards,
  {
    readonly snapshot: Effect.Effect<AgentGuardSnapshot>;
    readonly changes: Stream.Stream<AgentGuardSnapshot>;
    readonly pause: (input: AgentPauseInput) => Effect.Effect<AgentPauseResult>;
    readonly resume: (input: AgentPauseInput) => Effect.Effect<AgentPauseResult>;
    /** For the keep-awake hold (lid-closed work) and the battery helper's forced sleep. */
    readonly hostRequests: Stream.Stream<AgentGuardHostRequest>;
    /** Runs one guard check now; the loop calls it on its own schedule. */
    readonly check: Effect.Effect<void>;
  }
>()("t3/background/AgentGuards") {}

const MAX_EVENTS = 300;
/** Error text from the orchestrator can be long; the log keeps the start. */
const MAX_DETAIL_LENGTH = 300;
const CHECK_EVERY = Duration.seconds(15);
const GUARD_REASONS: ReadonlyArray<GuardReason> = ["battery", "heat", "network"];

const unknownInputs: AgentGuardInputs = {
  batteryPercent: null,
  onBattery: "unknown",
  lidClosed: "unknown",
  thermalState: "unknown",
  online: "unknown",
};

/** What survives a restart: who is paused and why, and the log. */
const PersistedState = Schema.Struct({
  pausedAllReasons: Schema.Array(AgentPauseReason),
  pausedThreads: Schema.Array(AgentPausedThread),
  events: Schema.Array(AgentGuardEvent),
});
type PersistedState = typeof PersistedState.Type;
const PersistedStateJson = Schema.fromJsonString(Schema.toCodecJson(PersistedState));
const encodePersistedState = Schema.encodeEffect(PersistedStateJson);
const decodePersistedState = Schema.decodeEffect(PersistedStateJson);

interface State {
  readonly policy: AgentGuardState;
  readonly inputs: AgentGuardInputs;
  readonly pausedAllReasons: ReadonlySet<AgentPauseReason>;
  readonly pausedThreads: ReadonlyMap<ThreadId, AgentPausedThread>;
  readonly guardSince: ReadonlyMap<GuardReason, DateTime.Utc>;
  readonly events: ReadonlyArray<AgentGuardEvent>;
  readonly nextEventId: number;
}

const REASON_LABEL: Record<AgentPauseReason, string> = {
  manual: "Paused by you",
  battery: "Low battery",
  heat: "Mac is hot",
  network: "Wi-Fi lost",
};

function guardTripped(policy: AgentGuardState, reason: GuardReason): boolean {
  return policy[reason].tripped;
}

/** Restores trips for guards that had agents paused, so their clear still resumes them. */
function policyFromPersisted(reasons: ReadonlyArray<AgentPauseReason>): AgentGuardState {
  const tripped = (reason: GuardReason) => reasons.includes(reason);
  const restore = <T extends { readonly tripped: boolean; readonly paused: boolean }>(
    track: T,
    reason: GuardReason,
  ): T => (tripped(reason) ? { ...track, tripped: true, paused: true } : track);
  return {
    battery: restore(initialAgentGuardState.battery, "battery"),
    heat: restore(initialAgentGuardState.heat, "heat"),
    network: restore(initialAgentGuardState.network, "network"),
  };
}

export const make = Effect.gen(function* () {
  const control = yield* AgentControl.AgentControl;
  const inputsReader = yield* AgentGuardInputsModule.AgentGuardInputsReader;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const filePath = path.join(config.stateDir, "agent-guards.json");

  const persisted: PersistedState = yield* fs.readFileString(filePath).pipe(
    Effect.flatMap(decodePersistedState),
    Effect.orElseSucceed(() => ({ pausedAllReasons: [], pausedThreads: [], events: [] })),
  );
  const now = yield* DateTime.now;
  const stateRef = yield* Ref.make<State>({
    policy: policyFromPersisted(persisted.pausedAllReasons),
    inputs: unknownInputs,
    pausedAllReasons: new Set(persisted.pausedAllReasons),
    pausedThreads: new Map(persisted.pausedThreads.map((entry) => [entry.threadId, entry])),
    guardSince: new Map(
      persisted.pausedAllReasons.flatMap((reason) =>
        reason === "manual" ? [] : [[reason, now] as const],
      ),
    ),
    events: persisted.events.slice(-MAX_EVENTS),
    nextEventId: 0,
  });
  const changes = yield* PubSub.sliding<AgentGuardSnapshot>(1);
  const hostRequests = yield* PubSub.sliding<AgentGuardHostRequest>(16);
  const lock = yield* Semaphore.make(1);

  const toSnapshot = (state: State): AgentGuardSnapshot => ({
    inputs: state.inputs,
    activeGuards: GUARD_REASONS.flatMap((reason) => {
      const since = state.guardSince.get(reason);
      return since === undefined ? [] : [{ reason, since }];
    }),
    pausedAllReasons: [...state.pausedAllReasons],
    pausedThreads: [...state.pausedThreads.values()],
    events: state.events,
  });

  const save = Effect.fn("AgentGuards.save")(
    function* (state: State) {
      const text = yield* encodePersistedState({
        pausedAllReasons: [...state.pausedAllReasons],
        pausedThreads: [...state.pausedThreads.values()],
        events: state.events,
      });
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      const temporary = `${filePath}.tmp`;
      yield* fs.writeFileString(temporary, text);
      yield* fs.rename(temporary, filePath);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("agent guards could not save their state", { cause }),
    ),
  );

  const publish = Effect.gen(function* () {
    const state = yield* Ref.get(stateRef);
    yield* save(state);
    yield* PubSub.publish(changes, toSnapshot(state));
  });

  const record = Effect.fn("AgentGuards.record")(function* (
    type: AgentGuardEventType,
    reason: AgentPauseReason,
    detail: string,
    threadId: ThreadId | null = null,
  ) {
    const at = yield* DateTime.now;
    const text =
      detail.length > MAX_DETAIL_LENGTH ? `${detail.slice(0, MAX_DETAIL_LENGTH - 1)}…` : detail;
    const last = (yield* Ref.get(stateRef)).events.at(-1);
    // A repeat of the newest entry adds nothing, and must not push real history out.
    if (
      last !== undefined &&
      last.type === type &&
      last.reason === reason &&
      last.threadId === threadId &&
      last.detail === text
    ) {
      return;
    }
    yield* Ref.update(stateRef, (state) => ({
      ...state,
      nextEventId: state.nextEventId + 1,
      events: [
        ...state.events,
        {
          id: `${DateTime.toEpochMillis(at)}-${state.nextEventId}`,
          at,
          type,
          reason,
          threadId,
          detail: text,
        },
      ].slice(-MAX_EVENTS),
    }));
    yield* Effect.logInfo("agent guard", { type, reason, threadId, detail: text });
  });

  const forget = (threadId: ThreadId) =>
    Ref.update(stateRef, (state) => {
      const pausedThreads = new Map(state.pausedThreads);
      pausedThreads.delete(threadId);
      return { ...state, pausedThreads };
    });

  /** A listed thread that runs again was resumed by a person, in the app or by its own Resume. */
  const forgetRunning = (activeIds: ReadonlyArray<ThreadId>) =>
    Ref.update(stateRef, (state) => {
      if (!activeIds.some((id) => state.pausedThreads.has(id))) return state;
      const pausedThreads = new Map(state.pausedThreads);
      for (const id of activeIds) pausedThreads.delete(id);
      return { ...state, pausedThreads };
    });

  const pauseOne = Effect.fn("AgentGuards.pauseOne")(function* (
    threadId: ThreadId,
    reason: AgentPauseReason,
    note: string,
    /** Off for a person's one-thread pause, so a bad thread id cannot fill the log. */
    logFailure = true,
  ) {
    if ((yield* Ref.get(stateRef)).pausedThreads.has(threadId)) return false;
    const runId = yield* control
      .pause(threadId, note)
      .pipe(
        Effect.catch((error) =>
          (logFailure
            ? record("pause-failed", reason, `Could not pause: ${error.message}`, threadId)
            : Effect.logWarning("agent pause failed", { threadId, error: error.message })
          ).pipe(Effect.as(null)),
        ),
      );
    if (runId === null) return false;
    const pausedAt = yield* DateTime.now;
    yield* Ref.update(stateRef, (state) => ({
      ...state,
      pausedThreads: new Map(state.pausedThreads).set(threadId, {
        threadId,
        runId,
        reason,
        pausedAt,
      }),
    }));
    yield* record("paused", reason, note, threadId);
    return true;
  });

  const resumeOne = Effect.fn("AgentGuards.resumeOne")(function* (
    entry: AgentPausedThread,
    by: "user" | "guard",
  ) {
    const { threadId, reason } = entry;
    const outcome = yield* control
      .resume(threadId, entry.runId, by)
      .pipe(
        Effect.catch((error) =>
          record("resume-failed", reason, `Could not resume: ${error.message}`, threadId).pipe(
            Effect.as("failed" as const),
          ),
        ),
      );
    // Whatever happened, VZN no longer holds it: a failed or impossible resume is the person's.
    yield* forget(threadId);
    switch (outcome) {
      case "needs-you":
        yield* record(
          "resume-needs-you",
          reason,
          "This agent cannot go on by itself. Open it and send a message.",
          threadId,
        );
        return false;
      case "resumed":
        yield* record("resumed", reason, "Went on", threadId);
        return true;
      // A person stopped, resumed or finished it since; their choice stands.
      case "skipped":
      case "failed":
        return false;
    }
  });

  const pauseAll = Effect.fn("AgentGuards.pauseAll")(function* (
    reason: AgentPauseReason,
    note: string,
  ) {
    yield* Ref.update(stateRef, (state) => ({
      ...state,
      pausedAllReasons: new Set(state.pausedAllReasons).add(reason),
    }));
    const ids = yield* control.activeThreadIds.pipe(
      Effect.catch((error) =>
        record("pause-failed", reason, `Could not list agents: ${error.message}`).pipe(
          Effect.as([] as ReadonlyArray<ThreadId>),
        ),
      ),
    );
    yield* forgetRunning(ids);
    const paused: ThreadId[] = [];
    for (const threadId of ids) {
      if (yield* pauseOne(threadId, reason, note)) paused.push(threadId);
    }
    return paused;
  });

  const resumeWhere = Effect.fn("AgentGuards.resumeWhere")(function* (
    matches: (entry: AgentPausedThread) => boolean,
    by: "user" | "guard",
  ) {
    const targets = [...(yield* Ref.get(stateRef)).pausedThreads.values()].filter(matches);
    const resumed: ThreadId[] = [];
    for (const entry of targets) {
      if (yield* resumeOne(entry, by)) resumed.push(entry.threadId);
    }
    return resumed;
  });

  const applyAction = Effect.fn("AgentGuards.applyAction")(function* (action: AgentGuardAction) {
    const at = yield* DateTime.now;
    switch (action.type) {
      case "trip": {
        yield* Ref.update(stateRef, (state) => ({
          ...state,
          guardSince: state.guardSince.has(action.reason)
            ? state.guardSince
            : new Map(state.guardSince).set(action.reason, at),
        }));
        if (!action.pause) {
          yield* record(
            "guard-tripped",
            action.reason,
            `${action.detail}. The lid is open, so agents keep going.`,
          );
          return;
        }
        yield* record("guard-tripped", action.reason, action.detail);
        yield* pauseAll(action.reason, `${REASON_LABEL[action.reason]}: ${action.detail}`);
        return;
      }
      case "clear": {
        yield* Ref.update(stateRef, (state) => {
          const guardSince = new Map(state.guardSince);
          guardSince.delete(action.reason);
          return { ...state, guardSince };
        });
        yield* record("guard-cleared", action.reason, action.detail);
        if (!action.resume) return;
        const remaining = yield* Ref.modify(stateRef, (state) => {
          const pausedAllReasons = new Set(state.pausedAllReasons);
          pausedAllReasons.delete(action.reason);
          return [pausedAllReasons, { ...state, pausedAllReasons }] as const;
        });
        // Another guard, or a person, still wants everyone paused.
        if (remaining.size > 0) return;
        yield* resumeWhere((entry) => entry.reason !== "manual", "guard");
        return;
      }
      case "release-hold":
      case "sleep-requested":
        yield* record(action.type, action.reason, action.detail);
        yield* PubSub.publish<AgentGuardHostRequest>(hostRequests, {
          type: action.type === "release-hold" ? "release-hold" : "sleep",
          reason: action.reason,
          detail: action.detail,
        });
        return;
    }
  });

  const check = lock.withPermits(1)(
    Effect.gen(function* () {
      const activeIds = yield* control.activeThreadIds.pipe(
        Effect.orElseSucceed((): ReadonlyArray<ThreadId> => []),
      );
      const listedBefore = (yield* Ref.get(stateRef)).pausedThreads.size;
      yield* forgetRunning(activeIds);
      const before = yield* Ref.get(stateRef);
      const anyTripped = GUARD_REASONS.some((reason) => guardTripped(before.policy, reason));
      const busy = before.pausedThreads.size > 0 || anyTripped || activeIds.length > 0;
      if (!busy) {
        // Nothing to guard: start the timers over when work comes back.
        // The nightly cap on heat resumes survives the reset.
        yield* Ref.update(stateRef, (state) => ({
          ...state,
          policy: {
            ...initialAgentGuardState,
            heat: {
              ...initialAgentGuardState.heat,
              autoResumes: state.policy.heat.autoResumes,
              windowStart: state.policy.heat.windowStart,
            },
          },
        }));
        return;
      }
      const inputs = yield* inputsReader.read;
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const { state: policy, actions } = stepAgentGuards(before.policy, inputs, nowMs);
      yield* Ref.update(stateRef, (state) => ({ ...state, policy, inputs }));
      for (const action of actions) yield* applyAction(action);
      const changedInputs = (Object.keys(inputs) as Array<keyof AgentGuardInputs>).some(
        (key) => inputs[key] !== before.inputs[key],
      );
      const forgotSome = before.pausedThreads.size !== listedBefore;
      if (actions.length > 0 || changedInputs || forgotSome) yield* publish;
    }),
  );

  const pause = (input: AgentPauseInput) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const threadIds =
          input.threadId === undefined
            ? yield* pauseAll("manual", REASON_LABEL.manual)
            : (yield* pauseOne(input.threadId, "manual", REASON_LABEL.manual, false))
              ? [input.threadId]
              : [];
        if (input.threadId === undefined && threadIds.length === 0) {
          yield* record("paused", "manual", "Paused by you; no agent was working");
        }
        yield* publish;
        return { threadIds, snapshot: toSnapshot(yield* Ref.get(stateRef)) };
      }),
    );

  const resume = (input: AgentPauseInput) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        let threadIds: ReadonlyArray<ThreadId>;
        if (input.threadId === undefined) {
          // A person's resume wins over every guard until each clears and trips again.
          yield* Ref.update(stateRef, (state) => ({
            ...state,
            pausedAllReasons: new Set<AgentPauseReason>(),
            policy: acknowledgeAgentGuards(state.policy),
          }));
          threadIds = yield* resumeWhere(() => true, "user");
          if (threadIds.length === 0) yield* record("resumed", "manual", "Resumed by you");
        } else {
          // Only a thread VZN paused; the app's own Resume covers the rest.
          const entry = (yield* Ref.get(stateRef)).pausedThreads.get(input.threadId);
          threadIds =
            entry !== undefined && (yield* resumeOne(entry, "user")) ? [entry.threadId] : [];
        }
        yield* publish;
        return { threadIds, snapshot: toSnapshot(yield* Ref.get(stateRef)) };
      }),
    );

  return AgentGuards.of({
    snapshot: Effect.map(Ref.get(stateRef), toSnapshot),
    changes: Stream.fromPubSub(changes),
    pause,
    resume,
    hostRequests: Stream.fromPubSub(hostRequests),
    check,
  });
});

export const layer = Layer.effect(
  AgentGuards,
  Effect.gen(function* () {
    const guards = yield* make;
    // Only a check or a person's call pauses anyone or writes the log; `ws.ts` refuses the calls.
    if (yield* lidClosedPreview) {
      yield* forkParked(
        guards.check.pipe(
          Effect.catchCause((cause) => Effect.logWarning("agent guard check failed", { cause })),
          Effect.repeat(Schedule.spaced(CHECK_EVERY)),
        ),
      );
    }
    return guards;
  }),
);
