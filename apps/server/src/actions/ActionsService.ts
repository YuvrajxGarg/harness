// @effect-diagnostics-next-line nodeBuiltinImport
import * as NodeOS from "node:os";

import {
  ActionsReadError,
  type ActionsAccessResult,
  type ActionsControlInput,
  type ActionsJobLogInput,
  type ActionsJobLogResult,
  type ActionsJobsResult,
  type ActionsListInput,
  type ActionsListResult,
  type ActionsQuota,
  type ActionsRelease,
  type ActionsReleaseInput,
  type ActionsReleaseResult,
  type ActionsRepositoryRef,
  type ActionsRunError,
  type ActionsRunRef,
  type ActionsTestThread,
  type ActionsTestsInput,
  type ActionsTestsResult,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { defaultTestEventsDirectory } from "@t3tools/shared/testEvents";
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
import { LiveTestFollowers } from "./liveTests.ts";
import {
  matchActionsThreads,
  readActionsThreadRows,
  readTestThreadRows,
  type UnmatchedRun,
} from "./actionsThreads.ts";

const READ_CONCURRENCY = 4;
const REPOSITORIES_TTL_MS = 10_000;
const MAX_HELD_RUNS = 100;
const MAX_HELD_COMMITS = 50;
const MAX_TEST_THREADS = 20;

/** Reads, and `control`: the one call that changes a run on the host, never a branch or setting. */
export class ActionsService extends Context.Service<
  ActionsService,
  {
    /** Runs of every repository the workspace's projects and folders hold. */
    readonly list: (input: ActionsListInput) => Effect.Effect<ActionsListResult, ActionsReadError>;
    readonly jobs: (input: ActionsRunRef) => Effect.Effect<ActionsJobsResult, ActionsReadError>;
    readonly jobLog: (
      input: ActionsJobLogInput,
    ) => Effect.Effect<ActionsJobLogResult, ActionsReadError>;
    /** What GitHub knows of one release: its commit's runs, and whether it is out. */
    readonly release: (
      input: ActionsReleaseInput,
    ) => Effect.Effect<ActionsReleaseResult, ActionsReadError>;
    /** Whether the account may rerun and cancel the repository's runs. */
    readonly access: (
      input: ActionsRepositoryRef,
    ) => Effect.Effect<ActionsAccessResult, ActionsReadError>;
    /** Reruns or cancels one run, after the person confirmed it. */
    readonly control: (input: ActionsControlInput) => Effect.Effect<void, ActionsReadError>;
    /** Agents' local test runs, live, from the files the test reporter writes. */
    readonly tests: (
      input: ActionsTestsInput,
    ) => Effect.Effect<ActionsTestsResult, ActionsReadError>;
  }
>()("t3/actions/ActionsService") {}

interface Repository extends PullRequestService.SupportedProject {
  readonly runsApi: ProviderWorkflowRuns;
}

/** One read's last answer. */
interface Held<A> {
  readonly gate: Semaphore.Semaphore;
  value: A | null;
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

const make = Effect.fn("ActionsService.make")(function* (testEventsDirectory: string) {
  const followers = new LiveTestFollowers(testEventsDirectory);
  const pullRequests = yield* PullRequestService.PullRequestService;
  const sql = yield* SqlClient.SqlClient;
  const heldRuns = new Map<string, Held<ReadonlyArray<ProviderWorkflowRun>>>();
  const heldCommits = new Map<string, Held<ReadonlyArray<ProviderWorkflowRun>>>();
  const heldReleases = new Map<string, Held<ReadonlyArray<ActionsRelease>>>();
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

  const lowestOf = (accounts: ReadonlyArray<string | null>) =>
    [...new Set(accounts)]
      .flatMap((account) => (account === null ? [] : (quotas.get(account) ?? [])))
      .reduce<ActionsQuota | null>(
        (lowest, quota) => (lowest === null || quota.remaining < lowest.remaining ? quota : lowest),
        null,
      );

  /** Reads when due, once for everyone asking at the same time, and answers from memory else. */
  const readHeld = <A>(
    map: Map<string, Held<A>>,
    key: string,
    account: string,
    options: {
      readonly forced: boolean;
      readonly pace: (value: A | null) => {
        readonly running: boolean;
        readonly lastRunAt: number | null;
      };
      readonly read: Effect.Effect<
        { readonly value: A; readonly quota: ActionsQuota | null },
        PullRequestProviderError
      >;
    },
  ) => {
    let entry = map.get(key);
    if (entry === undefined) {
      entry = {
        gate: Semaphore.makeUnsafe(1),
        value: null,
        readAt: null,
        failedAt: null,
        error: null,
      };
      map.set(key, entry);
    }
    const held = entry;
    return held.gate.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const due = runsReadDue(
          { ...held, ...options.pace(held.value) },
          { now, forced: options.forced, quota: quotas.get(account) ?? null },
        );
        if (due) {
          yield* options.read.pipe(
            Effect.matchEffect({
              onSuccess: ({ value, quota }) =>
                Effect.sync(() => {
                  remember(account, quota);
                  held.value = value;
                  held.readAt = now;
                  held.failedAt = null;
                  held.error = null;
                }),
              onFailure: (error) =>
                Effect.sync(() => {
                  held.failedAt = now;
                  held.error = toRunError(error);
                  // What the account can no longer read is not shown from memory.
                  if (held.error.reason === "signed-out" || held.error.reason === "no-access") {
                    held.value = null;
                    held.readAt = null;
                  }
                }),
            }),
          );
        }
        return { account, value: held.value, readAt: held.readAt, error: held.error };
      }),
    );
  };

  const readRuns = Effect.fn("ActionsService.readRuns")(function* (
    repository: Repository,
    forced: boolean,
  ) {
    const account = yield* accountOf(repository);
    const { value, ...read } = yield* readHeld(
      heldRuns,
      `${account}\0${repository.cursorKey}`,
      account,
      {
        forced,
        pace: (runs) => ({
          running: runs?.some((run) => !isDone(run)) ?? false,
          lastRunAt: runs?.[0] === undefined ? null : Date.parse(runs[0].createdAt),
        }),
        read: repository.runsApi
          .list(refOf(repository))
          .pipe(Effect.map(({ runs, quota }) => ({ value: runs, quota }))),
      },
    );
    return { ...read, runs: value ?? [] };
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
      const accounts = read.map(({ account }) => account);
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
        quota: lowestOf(accounts),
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

  const findRepository = (all: ReadonlyArray<Repository>, host: string, name: string) =>
    all.find(
      (entry) =>
        entry.host === host.toLowerCase() && entry.repository.toLowerCase() === name.toLowerCase(),
    );

  // Only a repository of the workspace is read, whatever the client asks for.
  const requireRepository = Effect.fn("ActionsService.requireRepository")(function* (
    operation: string,
    input: ActionsRepositoryRef,
  ) {
    const found = findRepository(yield* readRepositories, input.host, input.repository);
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

  // The client asks only while a release is under way, so every ask may read at the busy pace.
  const busy = () => ({ running: true, lastRunAt: null });

  const unread = (error: ActionsRunError) => ({
    account: null,
    value: null,
    readAt: null,
    error,
  });
  const notInWorkspace = unread({
    reason: "no-access",
    detail: "This repository is not in any of your projects.",
  });

  const release: ActionsService["Service"]["release"] = Effect.fn("ActionsService.release")(
    function* (input) {
      const all = yield* readRepositories;
      const readCommit = Effect.fnUntraced(function* (
        asked: NonNullable<ActionsReleaseInput["commit"]>,
      ) {
        const repository = findRepository(all, input.host, asked.repository);
        if (repository === undefined) return { runs: [], ...notInWorkspace };
        const account = yield* accountOf(repository);
        const { value, ...read } = yield* readHeld(
          heldCommits,
          `${account}\0${repository.cursorKey}\0${asked.sha}`,
          account,
          {
            forced: false,
            pace: busy,
            read: repository.runsApi
              .listOfCommit({ ...refOf(repository), sha: asked.sha })
              .pipe(Effect.map(({ runs, quota }) => ({ value: runs, quota }))),
          },
        );
        return {
          ...read,
          runs: (value ?? []).map(({ pullRequests: _prs, ...run }) => ({
            ...run,
            projectId: repository.project.id,
            host: repository.host,
            repository: repository.repository,
            threads: [],
          })),
        };
      });
      const readRelease = Effect.fnUntraced(function* (
        asked: NonNullable<ActionsReleaseInput["release"]>,
      ) {
        const repository = findRepository(all, input.host, asked.repository);
        if (repository === undefined) return { found: null, ...notInWorkspace };
        const account = yield* accountOf(repository);
        const { value, ...read } = yield* readHeld(
          heldReleases,
          `${account}\0${repository.cursorKey}`,
          account,
          {
            forced: false,
            pace: busy,
            read: repository.runsApi
              .releases(refOf(repository))
              .pipe(Effect.map(({ releases, quota }) => ({ value: releases, quota }))),
          },
        );
        const version = asked.version.replace(/^v/, "");
        const named = (value ?? []).filter(({ tag }) => tag === version || tag === `v${version}`);
        return {
          ...read,
          // Two drafts may share a tag, and one that is out settles it.
          found: named.find(({ state }) => state === "published") ?? named[0] ?? null,
        };
      });
      const [commit, found] = yield* Effect.all(
        [
          input.commit === undefined
            ? Effect.succeed(null)
            : readCommit(input.commit).pipe(
                Effect.catch((error) => Effect.succeed({ runs: [], ...unread(toRunError(error)) })),
              ),
          input.release === undefined
            ? Effect.succeed(null)
            : readRelease(input.release).pipe(
                Effect.catch((error) =>
                  Effect.succeed({ found: null, ...unread(toRunError(error)) }),
                ),
              ),
        ],
        { concurrency: 2 },
      );
      trim(heldCommits, MAX_HELD_COMMITS);
      trim(heldReleases, MAX_HELD_COMMITS);
      return {
        commit:
          commit === null
            ? null
            : { runs: commit.runs, readAt: commit.readAt, error: commit.error },
        release:
          found === null ? null : { found: found.found, readAt: found.readAt, error: found.error },
        quota: lowestOf([commit?.account ?? null, found?.account ?? null]),
      };
    },
  );

  const notServed = (operation: string) =>
    new ActionsReadError({
      operation,
      reason: "failed",
      detail: "VZN can't rerun or cancel runs on this host.",
    });

  // Asked once when a run is opened; the host keeps an unchanged answer free.
  const access: ActionsService["Service"]["access"] = Effect.fn("ActionsService.access")(
    function* (input) {
      const operation = "access";
      const repository = yield* requireRepository(operation, input);
      if (repository.runsApi.access === undefined) return { canControlRuns: false };
      const account = yield* accountOf(repository).pipe(Effect.mapError(readError(operation)));
      const read = yield* repository.runsApi
        .access(refOf(repository))
        .pipe(Effect.mapError(readError(operation)));
      remember(account, read.quota);
      return { canControlRuns: read.canControlRuns };
    },
  );

  const control: ActionsService["Service"]["control"] = Effect.fn("ActionsService.control")(
    function* (input) {
      const operation = "control";
      const repository = yield* requireRepository(operation, input);
      const act = repository.runsApi.control;
      if (act === undefined) return yield* notServed(operation);
      yield* act({
        ...refOf(repository),
        runId: input.runId,
        attempt: input.attempt,
        control: input.control,
      }).pipe(Effect.mapError(readError(operation)));
    },
  );

  const tests: ActionsService["Service"]["tests"] = Effect.fn("ActionsService.tests")(
    function* (input) {
      const now = yield* Clock.currentTimeMillis;
      const asked =
        input.threadIds ??
        (yield* Effect.promise(() => followers.recentThreadIds(now, MAX_TEST_THREADS)));
      const ids = [...new Set(asked)].slice(0, MAX_TEST_THREADS);
      if (ids.length === 0) return { threads: [], at: now };
      // Only threads of this install are shown: the folder is shared by every VZN of the account.
      const rows = yield* readTestThreadRows(ids).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(
          (cause) =>
            new ActionsReadError({
              operation: "tests",
              reason: "failed",
              detail: "The thread list could not be read.",
              cause,
            }),
        ),
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const threads = yield* Effect.forEach(
        ids,
        (id) => {
          const row = byId.get(id);
          if (row === undefined) return Effect.succeed(null);
          // A file that cannot be read shows as no tests.
          return Effect.promise(() => followers.read(id, now).catch(() => null)).pipe(
            Effect.map((read): ActionsTestThread | null =>
              read === null
                ? null
                : {
                    threadId: ThreadId.make(row.id),
                    projectId: ProjectId.make(row.projectId),
                    title: row.title,
                    version: read.version,
                    runs: input.known?.[id] === read.version ? null : read.runs,
                  },
            ),
          );
        },
        { concurrency: 4 },
      );
      return { threads: threads.filter((thread) => thread !== null), at: now };
    },
  );

  return ActionsService.of({ list, jobs, jobLog, release, access, control, tests });
});

export const layer = Layer.effect(
  ActionsService,
  make(defaultTestEventsDirectory(process.env, NodeOS.homedir())),
);

/** For tests: live test files are read from `testEventsDirectory`. */
export const layerWith = (options: { readonly testEventsDirectory: string }) =>
  Layer.effect(ActionsService, make(options.testEventsDirectory));
