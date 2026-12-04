import {
  CommandId,
  isProviderNativeSubagentThread,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type ThreadId,
} from "@t3tools/contracts";
import { unsentManualContinuationSource } from "@t3tools/shared/orchestrationV2ManualContinuation";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { continuePrompt } from "../orchestration-v2/RestartContinuation.ts";

export class AgentControlError extends Schema.TaggedError<AgentControlError>()(
  "AgentControlError",
  { message: Schema.String },
) {}

export type AgentResumeOutcome = "resumed" | "queue-released" | "needs-you";

/**
 * Pause and resume, per thread, through the same commands as the app's Stop and Resume buttons,
 * so each provider pauses and resumes exactly as well as it does there.
 */
export class AgentControl extends Context.Service<
  AgentControl,
  {
    /** Threads with a run in progress that VZN can stop; a provider's own subagents stop with their parent. */
    readonly activeThreadIds: Effect.Effect<ReadonlyArray<ThreadId>, AgentControlError>;
    /** Stops the run in progress and holds the thread's queue. False when nothing was running. */
    readonly pause: (threadId: ThreadId, note: string) => Effect.Effect<boolean, AgentControlError>;
    readonly resume: (
      threadId: ThreadId,
      by: "user" | "guard",
    ) => Effect.Effect<AgentResumeOutcome, AgentControlError>;
  }
>()("t3/background/AgentControl") {}

const ACTIVE_STATUSES = new Set<OrchestrationV2Run["status"]>(["preparing", "starting", "running"]);

type ResumeRecords = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "attempts"
  | "providerTurns"
  | "providerThreads"
  | "providerSessions"
  | "runtimeRequests"
>;

function runSupportsNativeResume(records: ResumeRecords, run: OrchestrationV2Run): boolean {
  const sessionId = records.providerThreads.find(
    (thread) => thread.id === run.providerThreadId,
  )?.providerSessionId;
  const session =
    sessionId == null
      ? records.providerSessions.findLast(
          (candidate) => candidate.providerInstanceId === run.providerInstanceId,
        )
      : records.providerSessions.find((candidate) => candidate.id === sessionId);
  return session?.capabilities.turns.supportsNativeResume !== false;
}

export type ResumePlan =
  | { readonly type: "continue"; readonly runId: OrchestrationV2Run["id"] }
  | { readonly type: "release-queue" }
  | { readonly type: "message" }
  | { readonly type: "needs-you" };

/** Mirrors the app's Resume button, plus a plain "continue" message where the provider cannot resume. */
export function planResume(records: ResumeRecords): ResumePlan {
  const run = latestExecutedRun(records.runs);
  const held = records.runs.some(
    (candidate) => candidate.status === "queued" && candidate.queueHeld === true,
  );
  if (run?.status !== "interrupted")
    return held ? { type: "release-queue" } : { type: "needs-you" };
  if (records.runtimeRequests.some((request) => request.status === "pending")) {
    return { type: "needs-you" };
  }
  if (
    runSupportsNativeResume(records, run) ||
    unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, records) !== undefined
  ) {
    return { type: "continue", runId: run.id };
  }
  return { type: "message" };
}

const toControlError = (cause: unknown) =>
  new AgentControlError({
    message: cause instanceof Error ? cause.message : "The orchestrator refused the command.",
  });

export const layer = Layer.effect(
  AgentControl,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orchestrator = yield* Orchestrator.OrchestratorV2;

    const activeThreadIds = Effect.gen(function* () {
      const rows = yield* sql<{ readonly threadId: ThreadId }>`
        SELECT DISTINCT thread_id AS "threadId" FROM orchestration_v2_projection_runs
        WHERE status IN ('preparing', 'starting', 'running')
      `;
      const ids: ThreadId[] = [];
      for (const row of rows) {
        const records = yield* orchestrator.getThreadRecords(row.threadId, []);
        if (!isProviderNativeSubagentThread(records.thread)) ids.push(row.threadId);
      }
      return ids;
    }).pipe(Effect.mapError(toControlError));

    const pause = Effect.fn("AgentControl.pause")(function* (threadId: ThreadId, note: string) {
      const records = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
      if (isProviderNativeSubagentThread(records.thread)) return false;
      const active = records.runs.find((run) => ACTIVE_STATUSES.has(run.status));
      if (active === undefined) return false;
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`agent-pause:${active.id}`),
        threadId,
        runId: active.id,
        reason: note,
        holdQueue: true,
      });
      return true;
    }, Effect.mapError(toControlError));

    const resume = Effect.fn("AgentControl.resume")(function* (
      threadId: ThreadId,
      by: "user" | "guard",
    ) {
      const records = yield* orchestrator.getThreadRecords(threadId, [
        "runs",
        "attempts",
        "providerTurns",
        "providerThreads",
        "providerSessions",
        "runtimeRequests",
      ]);
      const plan = planResume(records);
      const delegated = records.thread.delegatedFrom != null;
      // A queue can be released more than once from the same run, so the time keeps ids apart.
      const key = `agent-resume:${threadId}:${yield* Clock.currentTimeMillis}`;
      switch (plan.type) {
        case "needs-you":
          return "needs-you" as const;
        case "release-queue":
          yield* orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make(key),
            threadId,
          });
          return "queue-released" as const;
        case "continue":
        case "message":
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(key),
            messageId: MessageId.make(key),
            threadId,
            ...(plan.type === "continue" ? { manualContinuationOfRunId: plan.runId } : {}),
            text: continuePrompt(delegated),
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: by === "user" ? "user" : "agent",
            creationSource: "server",
          });
          return "resumed" as const;
      }
    }, Effect.mapError(toControlError));

    return AgentControl.of({ activeThreadIds, pause, resume });
  }),
);
