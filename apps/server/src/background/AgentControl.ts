import {
  CommandId,
  isProviderNativeSubagentThread,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { unsentManualContinuationSource } from "@t3tools/shared/orchestrationV2ManualContinuation";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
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

/** `skipped`: the run VZN stopped is no longer the stopped one, so a person has acted since. */
export type AgentResumeOutcome = "resumed" | "needs-you" | "skipped";

/**
 * Pause and resume, per thread, through the same commands as the app's Stop and Resume buttons,
 * so each provider pauses and resumes exactly as well as it does there.
 */
export class AgentControl extends Context.Service<
  AgentControl,
  {
    /** Threads with a run in progress that VZN can stop; a provider's own subagents stop with their parent. */
    readonly activeThreadIds: Effect.Effect<ReadonlyArray<ThreadId>, AgentControlError>;
    /** Stops the run in progress and holds the thread's queue. The stopped run, or null when nothing ran. */
    readonly pause: (
      threadId: ThreadId,
      note: string,
    ) => Effect.Effect<RunId | null, AgentControlError>;
    /** Continues `pausedRunId` only while it is still the thread's latest run and still stopped. */
    readonly resume: (
      threadId: ThreadId,
      pausedRunId: RunId,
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
  | {
      readonly type: "continue" | "message";
      readonly runId: RunId;
      /** Waiting messages the pause held, released after the continuation as Resume does. */
      readonly releaseQueue: boolean;
    }
  | { readonly type: "needs-you" }
  | { readonly type: "skip" };

/**
 * Mirrors the app's Resume button, plus a plain "continue" message where the provider cannot
 * resume. Anything but the paused run, still stopped and still latest, means a person stepped in.
 */
export function planResume(records: ResumeRecords, pausedRunId: RunId): ResumePlan {
  const run = latestExecutedRun(records.runs);
  if (run?.id !== pausedRunId || run.status !== "interrupted") return { type: "skip" };
  if (records.runtimeRequests.some((request) => request.status === "pending")) {
    return { type: "needs-you" };
  }
  const releaseQueue = records.runs.some(
    (candidate) => candidate.status === "queued" && candidate.queueHeld === true,
  );
  const native =
    runSupportsNativeResume(records, run) ||
    unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, records) !== undefined;
  return { type: native ? "continue" : "message", runId: run.id, releaseQueue };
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
      if (isProviderNativeSubagentThread(records.thread)) return null;
      const active = records.runs.find((run) => ACTIVE_STATUSES.has(run.status));
      if (active === undefined) return null;
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`agent-pause:${active.id}`),
        threadId,
        runId: active.id,
        reason: note,
        holdQueue: true,
      });
      return active.id;
    }, Effect.mapError(toControlError));

    const resume = Effect.fn("AgentControl.resume")(function* (
      threadId: ThreadId,
      pausedRunId: RunId,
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
      const plan = planResume(records, pausedRunId);
      if (plan.type === "skip" || plan.type === "needs-you")
        return plan.type === "skip" ? "skipped" : "needs-you";
      const delegated = records.thread.delegatedFrom != null;
      const key = `agent-resume:${plan.runId}`;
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
      // A server message leaves a held queue held; the app's Resume releases it next, and so does
      // this. The waiting messages then run after the continuation, in their order.
      if (plan.releaseQueue) {
        yield* orchestrator.dispatch({
          type: "queue.resume",
          commandId: CommandId.make(`${key}:queue`),
          threadId,
        });
      }
      return "resumed" as const;
    }, Effect.mapError(toControlError));

    return AgentControl.of({ activeThreadIds, pause, resume });
  }),
);
