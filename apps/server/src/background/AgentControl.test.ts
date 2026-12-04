import { RunId, ThreadId, type OrchestrationV2ServerCommand } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as AgentControl from "./AgentControl.ts";

type Records = Parameters<typeof AgentControl.planResume>[0];

const at = DateTime.makeUnsafe("2026-12-04T01:00:00.000Z");
const paused = RunId.make("run-1");
const threadId = ThreadId.make("thread-1");

function records(input: {
  readonly status: string;
  readonly latestId?: string;
  readonly nativeResume?: boolean;
  readonly held?: boolean;
  readonly pendingRequest?: boolean;
  readonly delivered?: boolean;
}): Records {
  const run = {
    id: input.latestId ?? "run-1",
    ordinal: 1,
    status: input.status,
    completedAt: at,
    providerThreadId: "pt-1",
    providerInstanceId: "claude",
  };
  const queued = {
    id: "run-queued",
    ordinal: 2,
    status: "queued",
    queueHeld: true,
    completedAt: null,
    providerThreadId: null,
    providerInstanceId: "claude",
  };
  return {
    thread: { id: threadId, lineage: {}, creationSource: "web", delegatedFrom: null },
    runs: input.held ? [run, queued] : [run],
    attempts: [{ id: "attempt-1", runId: run.id, attemptOrdinal: 1, reason: "initial" }],
    providerTurns:
      input.delivered === false ? [] : [{ runAttemptId: "attempt-1", promptDropped: false }],
    providerThreads: [{ id: "pt-1", providerSessionId: "ps-1" }],
    providerSessions: [
      {
        id: "ps-1",
        providerInstanceId: "claude",
        capabilities: { turns: { supportsNativeResume: input.nativeResume ?? true } },
      },
    ],
    runtimeRequests: input.pendingRequest ? [{ status: "pending" }] : [],
  } as unknown as Records;
}

describe("planResume", () => {
  it("continues the paused run where the provider can resume it", () => {
    expect(AgentControl.planResume(records({ status: "interrupted" }), paused)).toEqual({
      type: "continue",
      runId: "run-1",
      releaseQueue: false,
    });
  });

  it("releases the messages the pause held, after the continuation", () => {
    expect(AgentControl.planResume(records({ status: "interrupted", held: true }), paused)).toEqual(
      { type: "continue", runId: "run-1", releaseQueue: true },
    );
  });

  it("sends a plain 'continue' message where the provider cannot resume", () => {
    expect(
      AgentControl.planResume(records({ status: "interrupted", nativeResume: false }), paused),
    ).toEqual({ type: "message", runId: "run-1", releaseQueue: false });
  });

  it("resends a message the provider never received, even without native resume", () => {
    expect(
      AgentControl.planResume(
        records({ status: "interrupted", nativeResume: false, delivered: false }),
        paused,
      ).type,
    ).toBe("continue");
  });

  it("leaves a thread with an open question to the person", () => {
    expect(
      AgentControl.planResume(records({ status: "interrupted", pendingRequest: true }), paused),
    ).toEqual({ type: "needs-you" });
  });

  it("skips a thread a person has stopped, resumed or finished since", () => {
    // Resumed and finished.
    expect(AgentControl.planResume(records({ status: "completed" }), paused)).toEqual({
      type: "skip",
    });
    // Resumed, then stopped again: a different run is the stopped one.
    expect(
      AgentControl.planResume(records({ status: "interrupted", latestId: "run-9" }), paused),
    ).toEqual({ type: "skip" });
  });
});

/** The real control layer, against an orchestrator that records what it is sent. */
const withControl = (projection: Records) =>
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
    const orchestrator = {
      getThreadRecords: () => Effect.succeed(projection),
      dispatch: (command: OrchestrationV2ServerCommand) =>
        Ref.update(sent, (list) => [...list, command]).pipe(
          Effect.as({ sequence: 1, storedEvents: [] }),
        ),
    } as unknown as Orchestrator.OrchestratorV2["Service"];
    const control = yield* Effect.service(AgentControl.AgentControl).pipe(
      Effect.provide(
        AgentControl.layer.pipe(
          Layer.provide(Layer.succeed(Orchestrator.OrchestratorV2, orchestrator)),
          Layer.provide(Layer.succeed(SqlClient.SqlClient, {} as SqlClient.SqlClient)),
        ),
      ),
    );
    return { control, sent };
  });

describe("AgentControl.layer", () => {
  it.effect("pauses with the queue held, and resumes the run then its waiting messages", () =>
    Effect.gen(function* () {
      const running = records({ status: "running", held: true });
      const pausing = yield* withControl(running);
      expect(yield* pausing.control.pause(threadId, "Low battery")).toBe("run-1");
      expect(yield* Ref.get(pausing.sent)).toMatchObject([
        { type: "run.interrupt", runId: "run-1", holdQueue: true, reason: "Low battery" },
      ]);

      const resuming = yield* withControl(records({ status: "interrupted", held: true }));
      expect(yield* resuming.control.resume(threadId, paused, "guard")).toBe("resumed");
      expect(yield* Ref.get(resuming.sent)).toMatchObject([
        {
          type: "message.dispatch",
          manualContinuationOfRunId: "run-1",
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "server",
        },
        { type: "queue.resume", threadId },
      ]);
    }),
  );

  it.effect("sends nothing when a person stopped the agent again", () =>
    Effect.gen(function* () {
      const { control, sent } = yield* withControl(
        records({ status: "interrupted", latestId: "run-9", held: true }),
      );
      expect(yield* control.resume(threadId, paused, "guard")).toBe("skipped");
      expect(yield* Ref.get(sent)).toEqual([]);
    }),
  );
});
