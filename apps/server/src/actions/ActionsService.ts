import {
  ActionsReadError,
  type ActionsJobLogInput,
  type ActionsJobLogResult,
  type ActionsJobsResult,
  type ActionsListInput,
  type ActionsListResult,
  type ActionsQuota,
  type ActionsRunError,
  type ActionsRunRef,
} from "@t3tools/contracts";
import type {
  ProviderWorkflowRun,
  ProviderWorkflowRuns,
  PullRequestProviderError,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { runsReadDue } from "./actionsPace.ts";
import { matchActionsThreads, readActionsThreadRows, type UnmatchedRun } from "./actionsThreads.ts";

const READ_CONCURRENCY = 4;
const REPOSITORIES_TTL_MS = 10_000;
const MAX_HELD_RUNS = 100;

/** Reads only. Nothing here changes a run, a branch or a setting on the host. */
export class ActionsService extends Context.Service<
  ActionsService,
  {
    /** Runs of every repository the workspace's projects and folders hold. */
    readonly list: (input: ActionsListInput) => Effect.Effect<ActionsListResult, ActionsReadError>;
    readonly jobs: (input: ActionsRunRef) => Effect.Effect<ActionsJobsResult, ActionsReadError>;
    readonly jobLog: (
      input: ActionsJobLogInput,
    ) => Effect.Effect<ActionsJobLogResult, ActionsReadError>;
  }
>()("t3/actions/ActionsService") {}

interface Repository extends PullRequestService.SupportedProject {
  readonly runsApi: ProviderWorkflowRuns;
}

interface HeldRuns {
  readonly gate: Semaphore.Semaphore;
  runs: ReadonlyArray<ProviderWorkflowRun>;
  readAt: number | null;
  failedAt: number | null;
  error: ActionsRunError | null;
}

function toRunError(error: PullRequestProviderError): ActionsRunError {
  switch (error.reason) {
    case "missing-tool":
    case "unauthenticated":
      return { reason: "signed-out", detail: "VZN is not signed in to GitHub." };
    case "rate-limited":
      return {
        reason: "rate-limited",
        detail: "GitHub's hourly limit is used up.",
        ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
      };
    case "forbidden":
    case "not-found":
      return {
        reason: "no-access",
        detail: error.accessHint ?? "Your GitHub account can't read this repository's Actions.",
      };
    case "failed":
      return { reason: "failed", detail: error.detail };
  }
}

const isDone = (run: ProviderWorkflowRun) => run.status !== "waiting" && run.status !== "running";

/** Keeps the newest entries of a map that would otherwise grow with every run opened. */
function trim(map: Map<string, unknown>, size: number) {
  for (const key of map.keys()) {
    if (map.size <= size) return;
    map.delete(key);
  }
}

const make = Effect.gen(function* () {
  const pullRequests = yield* PullRequestService.PullRequestService;
  const sql = yield* SqlClient.SqlClient;
  const heldRuns = new Map<string, HeldRuns>();
  const quotas = new Map<string, ActionsQuota>();
  const repositoriesGate = yield* Semaphore.make(1);
  let repositories: { readonly at: number; readonly value: ReadonlyArray<Repository> } | null =
    null;

  const readRepositories = repositoriesGate.withPermit(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (repositories !== null && now - repositories.at < REPOSITORIES_TTL_MS) {
        return repositories.value;
      }
      const listed = yield* pullRequests.workspaceRepositories.pipe(
        Effect.mapError(
          (cause) =>
            new ActionsReadError({
              operation: "listRepositories",
              reason: "failed",
              detail: "The project list could not be read.",
              cause,
            }),
        ),
      );
      const value = listed.flatMap((entry): ReadonlyArray<Repository> =>
        entry.api.workflowRuns === undefined ? [] : [{ ...entry, runsApi: entry.api.workflowRuns }],
      );
      repositories = { at: now, value };
      return value;
    }),
  );

  const refOf = (repository: Repository) => ({
    cwd: repository.project.workspaceRoot,
    repository: repository.repository,
    host: repository.host,
  });

  // Held answers belong to one account: signing in as another starts from nothing.
  const accountOf = (repository: Repository) =>
    repository.runsApi
      .identity(refOf(repository))
      .pipe(Effect.map((identity) => `${identity}\0${repository.host}`));

  const remember = (account: string, quota: ActionsQuota | null) => {
    if (quota !== null) quotas.set(account, quota);
  };

  const readRuns = Effect.fn("ActionsService.readRuns")(function* (
    repository: Repository,
    forced: boolean,
  ) {
    const account = yield* accountOf(repository);
    const key = `${account}\0${repository.cursorKey}`;
    let held = heldRuns.get(key);
    if (held === undefined) {
      held = {
        gate: Semaphore.makeUnsafe(1),
        runs: [],
        readAt: null,
        failedAt: null,
        error: null,
      };
      heldRuns.set(key, held);
    }
    const entry = held;
    return yield* entry.gate.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const due = runsReadDue(
          {
            ...entry,
            running: entry.runs.some((run) => !isDone(run)),
            lastRunAt: entry.runs[0] === undefined ? null : Date.parse(entry.runs[0].createdAt),
          },
          { now, forced, quota: quotas.get(account) ?? null },
        );
        if (due) {
          yield* repository.runsApi.list(refOf(repository)).pipe(
            Effect.matchEffect({
              onSuccess: ({ runs, quota }) =>
                Effect.sync(() => {
                  remember(account, quota);
                  entry.runs = runs;
                  entry.readAt = now;
                  entry.failedAt = null;
                  entry.error = null;
                }),
              onFailure: (error) =>
                Effect.sync(() => {
                  entry.failedAt = now;
                  entry.error = toRunError(error);
                  // Runs the account can no longer read are not shown from memory.
                  if (entry.error.reason === "signed-out" || entry.error.reason === "no-access") {
                    entry.runs = [];
                    entry.readAt = null;
                  }
                }),
            }),
          );
        }
        return { account, runs: entry.runs, readAt: entry.readAt, error: entry.error };
      }),
    );
  });

  const list: ActionsService["Service"]["list"] = Effect.fn("ActionsService.list")(
    function* (input) {
      const all = yield* readRepositories;
      const read = yield* Effect.forEach(
        all,
        (repository) =>
          readRuns(repository, input.refresh === true).pipe(
            Effect.catchTags({
              PullRequestProviderError: (error) =>
                Effect.succeed({
                  account: null,
                  runs: [] as ReadonlyArray<ProviderWorkflowRun>,
                  readAt: null,
                  error: toRunError(error),
                }),
            }),
            Effect.map((answer) => ({ repository, ...answer })),
          ),
        { concurrency: READ_CONCURRENCY },
      );
      trim(heldRuns, Math.max(MAX_HELD_RUNS, all.length * 2));
      const unmatched = read.flatMap(({ repository, runs }) =>
        runs.map((run): UnmatchedRun => ({
          ...run,
          projectId: repository.project.id,
          host: repository.host,
          repository: repository.repository,
        })),
      );
      const rows = yield* readActionsThreadRows(unmatched).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        // Runs are worth showing without their threads.
        Effect.catch((cause) =>
          Effect.logWarning("Could not match Actions runs to threads", { cause }).pipe(
            Effect.as([]),
          ),
        ),
      );
      const accounts = new Set(read.flatMap(({ account }) => (account === null ? [] : [account])));
      return {
        runs: unmatched
          .map((run) => {
            const { pullRequests: _prs, ...shown } = run;
            return { ...shown, threads: matchActionsThreads(run, rows) };
          })
          .toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)),
        repositories: read.map(({ repository, readAt, error }) => ({
          projectId: repository.project.id,
          host: repository.host,
          repository: repository.repository,
          readAt,
          error,
        })),
        quota: [...accounts]
          .flatMap((account) => quotas.get(account) ?? [])
          .reduce<ActionsQuota | null>(
            (lowest, quota) =>
              lowest === null || quota.remaining < lowest.remaining ? quota : lowest,
            null,
          ),
      };
    },
  );

  const readError = (operation: string) => (error: PullRequestProviderError) => {
    const { reason, detail, retryAt } = toRunError(error);
    return new ActionsReadError({
      operation,
      reason,
      detail,
      ...(retryAt === undefined ? {} : { retryAt }),
      cause: error,
    });
  };

  // Only a repository of the workspace is read, whatever the client asks for.
  const requireRepository = Effect.fn("ActionsService.requireRepository")(function* (
    operation: string,
    input: ActionsRunRef,
  ) {
    const host = input.host.toLowerCase();
    const repository = input.repository.toLowerCase();
    const found = (yield* readRepositories).find(
      (entry) => entry.host === host && entry.repository.toLowerCase() === repository,
    );
    if (found === undefined) {
      return yield* new ActionsReadError({
        operation,
        reason: "no-access",
        detail: "This repository is not in any of your projects.",
      });
    }
    return found;
  });

  // Nothing is held here for jobs and logs: every read asks the host again, as the account of that
  // moment, so neither outlives access. The host's reader keeps an unchanged answer free.
  const jobs: ActionsService["Service"]["jobs"] = Effect.fn("ActionsService.jobs")(
    function* (input) {
      const operation = "jobs";
      const repository = yield* requireRepository(operation, input);
      const account = yield* accountOf(repository).pipe(Effect.mapError(readError(operation)));
      const read = yield* repository.runsApi
        .jobs({ ...refOf(repository), runId: input.runId, attempt: input.attempt })
        .pipe(Effect.mapError(readError(operation)));
      remember(account, read.quota);
      return read;
    },
  );

  const jobLog: ActionsService["Service"]["jobLog"] = Effect.fn("ActionsService.jobLog")(
    function* (input) {
      const operation = "jobLog";
      const repository = yield* requireRepository(operation, input);
      return yield* repository.runsApi
        .jobLog({ ...refOf(repository), jobId: input.jobId })
        .pipe(Effect.mapError(readError(operation)));
    },
  );

  return ActionsService.of({ list, jobs, jobLog });
});

export const layer = Layer.effect(ActionsService, make);
