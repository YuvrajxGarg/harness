import * as NodeServices from "@effect/platform-node/NodeServices";
import { ThreadId, type AgentGuardInputs, type AgentGuardSnapshot } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GuardInputs from "./AgentGuardInputs.ts";
import * as AgentGuards from "./AgentGuards.ts";
import * as HostControl from "./HostControl.ts";

const calm: AgentGuardInputs = {
  batteryPercent: 80,
  onBattery: "false",
  lidClosed: "false",
  thermalState: "nominal",
  online: "true",
};

const working = ThreadId.make("thread-working");

/** Fake guards, host readings and `pmset`; `calls` records what was asked of them, in order. */
const makeHarness = Effect.fn("test.hostControlHarness")(function* (
  options: {
    readonly platform?: NodeJS.Platform;
    readonly inputs?: AgentGuardInputs;
    readonly activeGuards?: AgentGuardSnapshot["activeGuards"];
    readonly exitCode?: number;
    readonly hostRequests?: Stream.Stream<AgentGuards.AgentGuardHostRequest>;
  } = {},
) {
  const calls = yield* Ref.make<ReadonlyArray<string>>([]);
  const note = (call: string) => Ref.update(calls, (list) => [...list, call]);
  const snapshot: AgentGuardSnapshot = {
    inputs: options.inputs ?? calm,
    activeGuards: options.activeGuards ?? [],
    pausedAllReasons: [],
    pausedThreads: [],
    events: [],
  };
  const layer = Layer.mergeAll(
    Layer.mock(AgentGuards.AgentGuards)({
      snapshot: Effect.succeed(snapshot),
      changes: Stream.never,
      hostRequests: options.hostRequests ?? Stream.never,
      pause: () => note("pause all").pipe(Effect.as({ threadIds: [working], snapshot })),
    }),
    Layer.succeed(GuardInputs.AgentGuardInputsReader, {
      read: Effect.succeed(options.inputs ?? calm),
    }),
    Layer.mock(ProcessRunner.ProcessRunner)({
      run: (input) =>
        note(`${input.command} ${input.args.join(" ")}`).pipe(
          Effect.as({
            stdout: "",
            stderr: "",
            code: ChildProcessSpawner.ExitCode(options.exitCode ?? 0),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          }),
        ),
    }),
    Layer.succeed(HostProcess.Platform, options.platform ?? "darwin"),
    ServerSettings.layerTest(),
  ).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-host-control-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return { calls, layer };
});

const holdChanges = Effect.fn("test.holdChanges")(function* (
  control: HostControl.HostControl["Service"],
) {
  const seen = yield* Queue.unbounded<HostControl.HostHold>();
  yield* control.holds.pipe(
    Stream.runForEach((hold) => Queue.offer(seen, hold)),
    Effect.forkScoped,
  );
  return seen;
});

describe("HostControl", () => {
  it.effect("stays awake for the asked time and then lets go", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        const holds = yield* holdChanges(service);
        expect(yield* Queue.take(holds)).toEqual({ enabled: true, manual: false });

        const started = yield* service.stayAwake({ minutes: 90 });
        expect(started.stayAwakeUntil).not.toBeNull();
        expect(yield* Queue.take(holds)).toEqual({ enabled: true, manual: true });

        yield* TestClock.adjust("89 minutes");
        expect(yield* Queue.size(holds)).toBe(0);
        yield* TestClock.adjust("2 minutes");
        expect(yield* Queue.take(holds)).toEqual({ enabled: true, manual: false });
        expect((yield* service.status).stayAwakeUntil).toBeNull();
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("the master switch ends a stay awake, refuses a new one and is remembered", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        yield* service.stayAwake({ minutes: 60 });
        const off = yield* service.setKeepAwake({ enabled: false });
        expect([off.keepAwakeEnabled, off.stayAwakeUntil]).toEqual([false, null]);
        expect((yield* service.stayAwake({ minutes: 60 })).stayAwakeUntil).toBeNull();

        const restarted = yield* HostControl.make;
        expect((yield* restarted.service.status).keepAwakeEnabled).toBe(false);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("does not start a stay awake while a heat guard holds with the lid closed", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        inputs: { ...calm, lidClosed: "true", thermalState: "serious" },
        activeGuards: [{ reason: "heat", since: yield* DateTime.now }],
      });
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        const status = yield* service.stayAwake({ minutes: 60 });
        expect([status.stayAwakeBlockedBy, status.stayAwakeUntil]).toEqual(["heat", null]);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("a guard that lets the computer sleep ends the stay awake", () =>
    Effect.gen(function* () {
      const requests = yield* Queue.unbounded<AgentGuards.AgentGuardHostRequest>();
      const harness = yield* makeHarness({ hostRequests: Stream.fromQueue(requests) });
      yield* Effect.gen(function* () {
        const { service, followGuards } = yield* HostControl.make;
        yield* Effect.forkScoped(followGuards);
        const holds = yield* holdChanges(service);
        yield* Queue.take(holds);
        yield* service.stayAwake({ minutes: 60 });
        yield* Queue.take(holds);

        yield* Queue.offer(requests, {
          type: "release-hold",
          reason: "battery",
          detail: "Battery at 25%",
        });
        expect(yield* Queue.take(holds)).toEqual({ enabled: true, manual: false });
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("sleep now pauses every agent first, then asks macOS once", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        expect(yield* service.sleepNow).toEqual({ accepted: true, pausedThreadIds: [working] });
        // A second tap while the first is on its way.
        expect(yield* service.sleepNow).toEqual({ accepted: true, pausedThreadIds: [] });
        // The answer leaves before the computer is asked to sleep.
        expect(yield* Ref.get(harness.calls)).toEqual(["pause all"]);
        yield* TestClock.adjust("3 seconds");
        expect(yield* Ref.get(harness.calls)).toEqual(["pause all", "/usr/bin/pmset sleepnow"]);
        expect((yield* service.status).sleepFailed).toBe(false);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("says so when macOS refuses to sleep", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ exitCode: 1 });
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        yield* service.sleepNow;
        yield* TestClock.adjust("3 seconds");
        expect((yield* service.status).sleepFailed).toBe(true);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("only a Mac is put to sleep", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ platform: "linux" });
      yield* Effect.gen(function* () {
        const { service } = yield* HostControl.make;
        expect(yield* service.sleepNow).toEqual({ accepted: false, pausedThreadIds: [] });
        expect((yield* service.status).canSleepNow).toBe(false);
        yield* TestClock.adjust("3 seconds");
        expect(yield* Ref.get(harness.calls)).toEqual([]);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );
});
