import * as NodeServices from "@effect/platform-node/NodeServices";
import { RunId, ThreadId, type AgentGuardInputs } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as AgentControl from "./AgentControl.ts";
import * as GuardInputs from "./AgentGuardInputs.ts";
import * as AgentGuards from "./AgentGuards.ts";

const parent = ThreadId.make("thread-parent");
const child = ThreadId.make("thread-child");
const other = ThreadId.make("thread-other");

const calm: AgentGuardInputs = {
  batteryPercent: 80,
  onBattery: "false",
  lidClosed: "true",
  thermalState: "nominal",
  online: "true",
};

/**
 * Fake agents and fake host readings; the clock is the test clock. Each thread's latest run is
 * tracked as the orchestrator would: a pause stops it, a person's Stop or Resume replaces it.
 */
const makeHarness = Effect.gen(function* () {
  const active = yield* Ref.make<ReadonlySet<ThreadId>>(new Set([parent, child]));
  const latestStopped = yield* Ref.make<ReadonlyMap<ThreadId, RunId>>(new Map());
  const runCount = yield* Ref.make(0);
  const calls = yield* Ref.make<ReadonlyArray<string>>([]);
  const resumeOutcome = yield* Ref.make<"resumed" | "needs-you">("resumed");
  const inputs = yield* Ref.make<AgentGuardInputs>(calm);
  const pauseError = yield* Ref.make<string | null>(null);
  const nextRunId = Ref.modify(runCount, (n) => [RunId.make(`run-${n + 1}`), n + 1] as const);
  const control = AgentControl.AgentControl.of({
    activeThreadIds: Effect.map(Ref.get(active), (ids) => [...ids]),
    pause: (threadId) =>
      Effect.gen(function* () {
        const error = yield* Ref.get(pauseError);
        if (error !== null) return yield* new AgentControl.AgentControlError({ message: error });
        const running = (yield* Ref.get(active)).has(threadId);
        if (!running) return null;
        const runId = yield* nextRunId;
        yield* Ref.update(active, (ids) => new Set([...ids].filter((id) => id !== threadId)));
        yield* Ref.update(latestStopped, (map) => new Map(map).set(threadId, runId));
        yield* Ref.update(calls, (list) => [...list, `pause ${threadId}`]);
        return runId;
      }),
    resume: (threadId, pausedRunId, by) =>
      Effect.gen(function* () {
        if ((yield* Ref.get(latestStopped)).get(threadId) !== pausedRunId)
          return "skipped" as const;
        const outcome = yield* Ref.get(resumeOutcome);
        if (outcome !== "needs-you") {
          yield* Ref.update(active, (ids) => new Set([...ids, threadId]));
          yield* Ref.update(latestStopped, (map) => {
            const next = new Map(map);
            next.delete(threadId);
            return next;
          });
        }
        yield* Ref.update(calls, (list) => [...list, `resume ${threadId} by ${by}`]);
        return outcome;
      }),
  });
  /** A person resumes the thread in the app: a new run starts. */
  const userResumes = (threadId: ThreadId) =>
    Effect.gen(function* () {
      yield* Ref.update(latestStopped, (map) => {
        const next = new Map(map);
        next.delete(threadId);
        return next;
      });
      yield* Ref.update(active, (ids) => new Set([...ids, threadId]));
    });
  /** A person presses Stop in the app: a different run is now the stopped one. */
  const userStops = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const runId = yield* nextRunId;
      yield* Ref.update(active, (ids) => new Set([...ids].filter((id) => id !== threadId)));
      yield* Ref.update(latestStopped, (map) => new Map(map).set(threadId, runId));
    });
  const layer = Layer.mergeAll(
    Layer.succeed(AgentControl.AgentControl, control),
    Layer.succeed(
      GuardInputs.AgentGuardInputsReader,
      GuardInputs.AgentGuardInputsReader.of({ read: Ref.get(inputs) }),
    ),
  );
  return { active, calls, resumeOutcome, inputs, pauseError, layer, userResumes, userStops };
});

type Harness = Effect.Success<typeof makeHarness>;

const configLayer = ServerConfig.layerTest(process.cwd(), { prefix: "agent-guards-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const withGuards = <A, E>(
  harness: Harness,
  body: (guards: AgentGuards.AgentGuards["Service"]) => Effect.Effect<A, E>,
) => AgentGuards.make.pipe(Effect.flatMap(body), Effect.provide(harness.layer));

const setInputs = (harness: Harness, patch: Partial<AgentGuardInputs>) =>
  Ref.set(harness.inputs, { ...calm, ...patch });

const checkAfter = (guards: AgentGuards.AgentGuards["Service"], duration: Duration.Input) =>
  TestClock.adjust(duration).pipe(Effect.andThen(guards.check));

describe("AgentGuards", () => {
  it.effect(
    "pauses every agent, children included, on low battery and resumes them on charge",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        yield* withGuards(harness, (guards) =>
          Effect.gen(function* () {
            yield* setInputs(harness, { onBattery: "true", batteryPercent: 25 });
            yield* guards.check;
            expect(yield* Ref.get(harness.calls)).toEqual([`pause ${parent}`, `pause ${child}`]);
            const paused = yield* guards.snapshot;
            expect(paused.pausedAllReasons).toEqual(["battery"]);
            expect(paused.pausedThreads.map((entry) => entry.reason)).toEqual([
              "battery",
              "battery",
            ]);
            expect(paused.activeGuards.map((guard) => guard.reason)).toEqual(["battery"]);

            yield* setInputs(harness, { onBattery: "false", batteryPercent: 30 });
            yield* checkAfter(guards, "15 seconds");
            expect((yield* Ref.get(harness.calls)).slice(2)).toEqual([
              `resume ${parent} by guard`,
              `resume ${child} by guard`,
            ]);
            const resumed = yield* guards.snapshot;
            expect(resumed.pausedThreads).toEqual([]);
            expect(resumed.pausedAllReasons).toEqual([]);
            expect(resumed.events.map((event) => [event.type, event.reason, event.detail])).toEqual(
              [
                ["guard-tripped", "battery", "Battery at 25%"],
                ["paused", "battery", "Low battery: Battery at 25%"],
                ["paused", "battery", "Low battery: Battery at 25%"],
                ["guard-cleared", "battery", "Charging, battery at 30%"],
                ["resumed", "battery", "Went on"],
                ["resumed", "battery", "Went on"],
              ],
            );
          }),
        );
      }).pipe(Effect.provide(configLayer)),
  );

  it.effect("shows Wi-Fi lost and Wi-Fi back, pausing after two minutes offline", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { online: "false" });
          yield* guards.check;
          yield* checkAfter(guards, "1 minute");
          expect(yield* Ref.get(harness.calls)).toEqual([]);
          yield* checkAfter(guards, "1 minute");
          expect((yield* guards.snapshot).pausedAllReasons).toEqual(["network"]);
          expect((yield* guards.snapshot).inputs.online).toBe("false");

          yield* setInputs(harness, { online: "true" });
          yield* checkAfter(guards, "15 seconds");
          yield* checkAfter(guards, "1 minute");
          const events = (yield* guards.snapshot).events.map((event) => event.detail);
          expect(events[0]).toBe("Wi-Fi lost");
          expect(events).toContain("Wi-Fi back");
          expect((yield* guards.snapshot).pausedThreads).toEqual([]);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("with the lid open, a guard only tells", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { onBattery: "true", batteryPercent: 20, lidClosed: "false" });
          yield* guards.check;
          expect(yield* Ref.get(harness.calls)).toEqual([]);
          const [event] = (yield* guards.snapshot).events;
          expect(event?.type).toBe("guard-tripped");
          expect(event?.detail).toContain("lid is open");
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("a guard clearing does not resume what a person paused", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* guards.pause({});
          yield* setInputs(harness, { thermalState: "serious" });
          yield* guards.check;
          yield* checkAfter(guards, "1 minute");
          yield* setInputs(harness, { thermalState: "nominal" });
          yield* checkAfter(guards, "1 minute");
          yield* checkAfter(guards, "5 minutes");
          expect(
            (yield* Ref.get(harness.calls)).filter((call) => call.startsWith("resume")),
          ).toEqual([]);
          expect((yield* guards.snapshot).pausedAllReasons).toEqual(["manual"]);

          const result = yield* guards.resume({});
          expect(result.threadIds).toEqual([parent, child]);
          expect(result.snapshot.pausedAllReasons).toEqual([]);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("a person's resume wins over a guard that still holds", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { onBattery: "true", batteryPercent: 20 });
          yield* guards.check;
          yield* guards.resume({});
          yield* checkAfter(guards, "15 seconds");
          yield* checkAfter(guards, "15 seconds");
          expect(yield* Ref.get(harness.calls)).toEqual([
            `pause ${parent}`,
            `pause ${child}`,
            `resume ${parent} by user`,
            `resume ${child} by user`,
          ]);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("pauses and resumes one agent", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* Ref.update(harness.active, (ids) => new Set([...ids, other]));
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          const paused = yield* guards.pause({ threadId: other });
          expect(paused.threadIds).toEqual([other]);
          expect(paused.snapshot.pausedAllReasons).toEqual([]);
          // Pausing it again changes nothing.
          expect((yield* guards.pause({ threadId: other })).threadIds).toEqual([]);
          const resumed = yield* guards.resume({ threadId: other });
          expect(resumed.threadIds).toEqual([other]);
          expect(yield* Ref.get(harness.calls)).toEqual([
            `pause ${other}`,
            `resume ${other} by user`,
          ]);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("says so when an agent cannot go on by itself", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* Ref.set(harness.resumeOutcome, "needs-you");
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* guards.pause({ threadId: parent });
          const result = yield* guards.resume({ threadId: parent });
          expect(result.threadIds).toEqual([]);
          expect(result.snapshot.pausedThreads).toEqual([]);
          expect(result.snapshot.events.at(-1)?.type).toBe("resume-needs-you");
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("remembers a guard pause across a restart and still resumes when it clears", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { online: "false" });
          yield* guards.check;
          yield* checkAfter(guards, "2 minutes");
        }),
      );
      expect(yield* Ref.get(harness.calls)).toEqual([`pause ${parent}`, `pause ${child}`]);

      // A new service reads the saved state, as the server does after a restart.
      yield* setInputs(harness, { online: "true" });
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          const restored = yield* guards.snapshot;
          expect(restored.pausedAllReasons).toEqual(["network"]);
          expect(restored.pausedThreads.map((entry) => entry.threadId)).toEqual([parent, child]);
          yield* guards.check;
          yield* checkAfter(guards, "1 minute");
          expect((yield* guards.snapshot).pausedThreads).toEqual([]);
        }),
      );
      expect((yield* Ref.get(harness.calls)).slice(2)).toEqual([
        `resume ${parent} by guard`,
        `resume ${child} by guard`,
      ]);
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("passes requests to let the Mac sleep to the hold and the helper", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { onBattery: "true", batteryPercent: 7 });
          yield* guards.check;
          const types = (yield* guards.snapshot).events.map((event) => event.type);
          expect(types).toContain("sleep-requested");
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("never restarts an agent a person stopped again after resuming it", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { onBattery: "true", batteryPercent: 20 });
          yield* guards.check;
          // In the app: Resume on the parent, then Stop.
          yield* harness.userResumes(parent);
          yield* harness.userStops(parent);
          yield* setInputs(harness, { onBattery: "false", batteryPercent: 40 });
          yield* checkAfter(guards, "15 seconds");
          expect((yield* Ref.get(harness.calls)).slice(2)).toEqual([`resume ${child} by guard`]);
          const snapshot = yield* guards.snapshot;
          expect(snapshot.pausedThreads).toEqual([]);
          expect(snapshot.events.some((event) => event.type === "resume-needs-you")).toBe(false);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("forgets an agent a person resumed, and pauses it again on the next trip", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { online: "false" });
          yield* guards.check;
          yield* checkAfter(guards, "2 minutes");
          yield* harness.userResumes(parent);
          yield* checkAfter(guards, "15 seconds");
          expect((yield* guards.snapshot).pausedThreads.map((entry) => entry.threadId)).toEqual([
            child,
          ]);
          // Battery now trips too: the running parent pauses again.
          yield* setInputs(harness, { online: "false", onBattery: "true", batteryPercent: 20 });
          yield* checkAfter(guards, "15 seconds");
          expect((yield* Ref.get(harness.calls)).at(-1)).toBe(`pause ${parent}`);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("cuts long error text in the log", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* Ref.set(harness.pauseError, "x".repeat(5_000));
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          yield* setInputs(harness, { onBattery: "true", batteryPercent: 20 });
          yield* guards.check;
          const failures = (yield* guards.snapshot).events.filter(
            (event) => event.type === "pause-failed",
          );
          expect(failures).toHaveLength(2);
          for (const failure of failures) expect(failure.detail.length).toBe(300);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );

  it.effect("keeps the log short: repeats are merged and bad thread ids are not logged", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness;
      yield* Ref.set(harness.active, new Set());
      yield* withGuards(harness, (guards) =>
        Effect.gen(function* () {
          for (let i = 0; i < 50; i++) yield* guards.pause({});
          yield* Ref.set(harness.pauseError, "Thread does not exist");
          for (let i = 0; i < 50; i++) yield* guards.pause({ threadId: other });
          const events = (yield* guards.snapshot).events;
          expect(events.map((event) => event.detail)).toEqual([
            "Paused by you; no agent was working",
          ]);
        }),
      );
    }).pipe(Effect.provide(configLayer)),
  );
});
