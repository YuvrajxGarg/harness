import {
  type AgentGuardInputs,
  type AgentPauseReason,
  HostControlStatus,
  type HostKeepAwakeInput,
  type HostSleepResult,
  type HostStayAwakeInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lidClosedPreview } from "@t3tools/shared/lidClosedPreview";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { ServerConfig } from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import * as AgentGuardInputsModule from "./AgentGuardInputs.ts";
import * as AgentGuards from "./AgentGuards.ts";

/** The session subject only the desktop app on this computer signs in with. */
export const THIS_COMPUTER_SUBJECT = "desktop-bootstrap";

/** Whether the keep-awake hold is allowed at all, and whether a person asked for it. */
export interface HostHold {
  readonly enabled: boolean;
  readonly manual: boolean;
}

export class HostControl extends Context.Service<
  HostControl,
  {
    readonly status: Effect.Effect<HostControlStatus>;
    /** The status now, then each change; host readings are refreshed while someone listens. */
    readonly changes: Stream.Stream<HostControlStatus>;
    readonly stayAwake: (input: HostStayAwakeInput) => Effect.Effect<HostControlStatus>;
    /** The master switch. The caller must be this computer's own app; `ws.ts` checks it. */
    readonly setKeepAwake: (input: HostKeepAwakeInput) => Effect.Effect<HostControlStatus>;
    readonly sleepNow: Effect.Effect<HostSleepResult>;
    /** What the keep-awake hold reads. */
    readonly holds: Stream.Stream<HostHold>;
  }
>()("t3/background/HostControl") {}

const SleepState = Schema.Struct({
  keepAwakeEnabled: Schema.Boolean,
  stayAwakeUntil: Schema.NullOr(Schema.DateTimeUtc),
});
type SleepState = typeof SleepState.Type;
const SleepStateJson = Schema.fromJsonString(Schema.toCodecJson(SleepState));
const encodeSleepState = Schema.encodeEffect(SleepStateJson);
const decodeSleepState = Schema.decodeEffect(SleepStateJson);

const INPUTS_FRESH_FOR = Duration.seconds(10);
const REFRESH_EVERY = Duration.seconds(15);
/** Short enough to notice the end after the computer slept, when timers stand still. */
const EXPIRY_LOOK_EVERY_MS = 30_000;
/** Time for the answer to reach the phone before the computer stops talking. */
const SLEEP_DELAY = Duration.seconds(2);

const sameStatus = Schema.toEquivalence(HostControlStatus);

const millisUntil = (until: DateTime.Utc) =>
  Effect.map(DateTime.now, (now) => DateTime.toEpochMillis(until) - DateTime.toEpochMillis(now));

const waitUntil = (until: DateTime.Utc): Effect.Effect<void> =>
  Effect.flatMap(millisUntil(until), (left) =>
    left <= 0
      ? Effect.void
      : Effect.sleep(Math.min(left, EXPIRY_LOOK_EVERY_MS)).pipe(Effect.andThen(waitUntil(until))),
  );

/** A heat or battery guard with the lid closed: staying awake then would work against it. */
function stayAwakeBlock(
  activeGuards: ReadonlyArray<{ readonly reason: AgentPauseReason }>,
  inputs: AgentGuardInputs,
): AgentPauseReason | null {
  if (inputs.lidClosed !== "true") return null;
  return (
    activeGuards.find((guard) => guard.reason === "battery" || guard.reason === "heat")?.reason ??
    null
  );
}

export const make = Effect.gen(function* () {
  const guards = yield* AgentGuards.AgentGuards;
  const inputsReader = yield* AgentGuardInputsModule.AgentGuardInputsReader;
  const settings = yield* Settings.ServerSettingsService;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const scope = yield* Effect.scope;
  const filePath = path.join(config.stateDir, "host-control.json");

  const persisted: SleepState = yield* fs.readFileString(filePath).pipe(
    Effect.flatMap(decodeSleepState),
    Effect.orElseSucceed(() => ({ keepAwakeEnabled: true, stayAwakeUntil: null })),
  );
  const stateRef = yield* SubscriptionRef.make<SleepState>(persisted);
  const sleepFailed = yield* SubscriptionRef.make(false);
  const sleeping = yield* Ref.make(false);
  const lock = yield* Semaphore.make(1);
  const inputs = yield* Effect.cachedWithTTL(inputsReader.read, INPUTS_FRESH_FOR);

  const save = Effect.fn("HostControl.save")(
    function* (state: SleepState) {
      const text = yield* encodeSleepState(state);
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      const temporary = `${filePath}.tmp`;
      yield* fs.writeFileString(temporary, text);
      yield* fs.rename(temporary, filePath);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("host control could not save its state", { cause }),
    ),
  );

  const change = (next: (state: SleepState) => SleepState) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const state = next(yield* SubscriptionRef.get(stateRef));
        yield* save(state);
        yield* SubscriptionRef.set(stateRef, state);
      }),
    );

  const status = Effect.gen(function* () {
    const state = yield* SubscriptionRef.get(stateRef);
    const [reading, snapshot, holdsWhileAgentsWork] = yield* Effect.all([
      inputs,
      guards.snapshot,
      settings.getSettings.pipe(
        Effect.map((value) => value.keepAwakeWhileAgentsWork),
        Effect.orElseSucceed(() => true),
      ),
    ]);
    const until =
      state.stayAwakeUntil !== null && (yield* millisUntil(state.stayAwakeUntil)) > 0
        ? state.stayAwakeUntil
        : null;
    return {
      inputs: reading,
      keepAwakeEnabled: state.keepAwakeEnabled,
      holdsWhileAgentsWork,
      stayAwakeUntil: until,
      stayAwakeBlockedBy: stayAwakeBlock(snapshot.activeGuards, reading),
      canSleepNow: platform === "darwin",
      sleepFailed: yield* SubscriptionRef.get(sleepFailed),
    } satisfies HostControlStatus;
  });

  /** Something that can change the status happened. */
  const nudge = <A, E, R>(source: Stream.Stream<A, E, R>) => Stream.map(source, () => null);
  const changes = Stream.unwrap(
    Effect.map(settings.subscribeChanges, (settingsChanges) =>
      Stream.mergeAll(
        [
          nudge(SubscriptionRef.changes(stateRef)),
          nudge(SubscriptionRef.changes(sleepFailed)),
          nudge(settingsChanges),
          nudge(guards.changes),
          nudge(Stream.fromSchedule(Schedule.spaced(REFRESH_EVERY))),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Stream.mapEffect(() => status),
        Stream.changesWith(sameStatus),
      ),
    ),
  );

  const holds = SubscriptionRef.changes(stateRef).pipe(
    Stream.switchMap(({ keepAwakeEnabled, stayAwakeUntil }) => {
      const idle: HostHold = { enabled: keepAwakeEnabled, manual: false };
      if (!keepAwakeEnabled || stayAwakeUntil === null) return Stream.succeed(idle);
      return Stream.unwrap(
        Effect.map(millisUntil(stayAwakeUntil), (left) =>
          left <= 0
            ? Stream.succeed(idle)
            : Stream.concat(
                Stream.succeed<HostHold>({ enabled: true, manual: true }),
                Stream.fromEffect(Effect.as(waitUntil(stayAwakeUntil), idle)),
              ),
        ),
      );
    }),
  );

  const stayAwake = Effect.fn("HostControl.stayAwake")(function* (input: HostStayAwakeInput) {
    const blocked = (yield* status).stayAwakeBlockedBy !== null;
    const stayAwakeUntil =
      input.minutes === null ? null : DateTime.add(yield* DateTime.now, { minutes: input.minutes });
    // Ending a hold is always allowed; starting one is not while a guard or the master says no.
    yield* change((state) =>
      stayAwakeUntil !== null && (blocked || !state.keepAwakeEnabled)
        ? state
        : { ...state, stayAwakeUntil },
    );
    return yield* status;
  });

  const setKeepAwake = Effect.fn("HostControl.setKeepAwake")(function* ({
    enabled,
  }: HostKeepAwakeInput) {
    yield* change((state) => ({
      keepAwakeEnabled: enabled,
      stayAwakeUntil: enabled ? state.stayAwakeUntil : null,
    }));
    return yield* status;
  });

  const putToSleep = Effect.sleep(SLEEP_DELAY).pipe(
    Effect.andThen(
      runner.run({ command: "/usr/bin/pmset", args: ["sleepnow"], timeout: "10 seconds" }),
    ),
    Effect.flatMap((output) =>
      output.code === 0
        ? Effect.void
        : Effect.logWarning("pmset sleepnow was refused", { stderr: output.stderr }).pipe(
            Effect.andThen(SubscriptionRef.set(sleepFailed, true)),
          ),
    ),
    Effect.catch((error) =>
      Effect.logWarning("pmset sleepnow failed", { error: error.message }).pipe(
        Effect.andThen(SubscriptionRef.set(sleepFailed, true)),
      ),
    ),
    Effect.ensuring(Ref.set(sleeping, false)),
  );

  const sleepNow = Effect.gen(function* () {
    if (platform !== "darwin") return { accepted: false, pausedThreadIds: [] };
    // A second tap while the first is on its way adds nothing.
    if (yield* Ref.getAndSet(sleeping, true)) return { accepted: true, pausedThreadIds: [] };
    return yield* Effect.gen(function* () {
      const paused = yield* guards.pause({});
      yield* change((state) => ({ ...state, stayAwakeUntil: null }));
      yield* SubscriptionRef.set(sleepFailed, false);
      yield* Effect.forkIn(putToSleep, scope);
      return { accepted: true, pausedThreadIds: paused.threadIds };
    }).pipe(Effect.onError(() => Ref.set(sleeping, false)));
  });

  /** A guard that lets the computer sleep ends a person's "stay awake" too. */
  const followGuards = guards.hostRequests.pipe(
    Stream.filter((request) => request.type === "release-hold"),
    Stream.runForEach(() => change((state) => ({ ...state, stayAwakeUntil: null }))),
  );

  return {
    service: HostControl.of({
      status,
      changes,
      stayAwake,
      setKeepAwake,
      sleepNow,
      holds,
    }),
    followGuards,
  };
});

export const layer = Layer.effect(
  HostControl,
  Effect.gen(function* () {
    const { service, followGuards } = yield* make;
    if (!(yield* lidClosedPreview)) {
      // Keep-awake follows its setting alone, whatever a preview run saved on this computer.
      return HostControl.of({
        ...service,
        holds: Stream.concat(Stream.succeed({ enabled: true, manual: false }), Stream.never),
      });
    }
    yield* forkParked(followGuards);
    return service;
  }),
);
