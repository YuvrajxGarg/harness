import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { planResume } from "./AgentControl.ts";

type Records = Parameters<typeof planResume>[0];

const at = DateTime.makeUnsafe("2026-12-04T01:00:00.000Z");

function records(input: {
  readonly status: string;
  readonly nativeResume?: boolean;
  readonly held?: boolean;
  readonly pendingRequest?: boolean;
  readonly delivered?: boolean;
}): Records {
  const run = {
    id: "run-1",
    ordinal: 1,
    status: input.status,
    completedAt: at,
    providerThreadId: "pt-1",
    providerInstanceId: "claude",
  };
  const queued = {
    id: "run-2",
    ordinal: 2,
    status: "queued",
    queueHeld: true,
    completedAt: null,
    providerThreadId: null,
    providerInstanceId: "claude",
  };
  return {
    thread: {},
    runs: input.held ? [run, queued] : [run],
    attempts: [{ id: "attempt-1", runId: "run-1", attemptOrdinal: 1, reason: "initial" }],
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
  it("continues a paused run where the provider can resume it", () => {
    expect(planResume(records({ status: "interrupted" }))).toEqual({
      type: "continue",
      runId: "run-1",
    });
  });

  it("sends a plain 'continue' message where the provider cannot resume", () => {
    expect(planResume(records({ status: "interrupted", nativeResume: false }))).toEqual({
      type: "message",
    });
  });

  it("resends a message the provider never received, even without native resume", () => {
    expect(
      planResume(records({ status: "interrupted", nativeResume: false, delivered: false })),
    ).toEqual({ type: "continue", runId: "run-1" });
  });

  it("releases waiting messages when the run had already ended", () => {
    expect(planResume(records({ status: "completed", held: true }))).toEqual({
      type: "release-queue",
    });
  });

  it("leaves a thread with an open question to the person", () => {
    expect(planResume(records({ status: "interrupted", pendingRequest: true }))).toEqual({
      type: "needs-you",
    });
    expect(planResume(records({ status: "completed" }))).toEqual({ type: "needs-you" });
  });
});
