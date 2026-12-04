import type { ActionsJobLogResult, ActionsRunControl } from "@t3tools/contracts";
import { normalizeHost } from "@t3tools/source-control-core/server/pullRequestUtils";
import {
  PullRequestProviderError,
  type ProviderQuota,
  type ProviderWorkflowRuns,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { definition } from "../shared/definition.ts";
import { GitHubPullRequestReadError } from "./GitHubPullRequestApi.ts";
import { gitHubProviderFailure } from "./GitHubPullRequestProvider.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";
import {
  decodeControlAccess,
  decodeJobs,
  decodeReleases,
  decodeRunState,
  decodeRuns,
  failureLines,
  testCounts,
} from "./gitHubActionsJson.ts";

const RUNS_PER_REPOSITORY = 30;
const RUNS_PER_COMMIT = 50;
const RELEASES_PER_REPOSITORY = 20;
const JOBS_PER_PAGE = 100;
const MAX_JOB_PAGES = 3;
const MAX_HELD_LOGS = 50;
const LOG_MAX_BYTES = 16 * 1024 * 1024;

/** Path-safe owner and name, so no repository name can reach another endpoint. */
function repositoryPath(repository: string): string | null {
  const parts = repository.trim().split("/").filter(Boolean);
  return parts.length === 2 &&
    parts.every((part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")
    ? parts.join("/")
    : null;
}

function quotaOf(headers: Readonly<Record<string, string | undefined>>): ProviderQuota | null {
  const limit = Number(headers["x-ratelimit-limit"]);
  const remaining = Number(headers["x-ratelimit-remaining"]);
  const reset = Number(headers["x-ratelimit-reset"]);
  return limit > 0 && Number.isInteger(remaining) && remaining >= 0 && Number.isInteger(reset)
    ? { limit, remaining, resetAt: reset * 1_000 }
    : null;
}

export const make = Effect.gen(function* () {
  const api = yield* GitHubRest.GitHubRest;

  // The last answer to each polled read with its ETag, so an unchanged one comes back as a 304,
  // which GitHub does not charge. Keyed by the account, never shared between two.
  const answers = yield* Cache.make({
    capacity: 256,
    timeToLive: "1 hour",
    lookup: (_key: string) =>
      Effect.succeed(Option.none<{ readonly etag: string; readonly value: unknown }>()),
  });

  // Logs by the credential that read them. A finished job's log never changes.
  const logs = yield* Cache.make({
    capacity: MAX_HELD_LOGS,
    timeToLive: "1 hour",
    lookup: (_key: string) => Effect.succeed(Option.none<ActionsJobLogResult>()),
  });

  const asCredential = (host: string, held: GitHubRequestPolicy.GitHubHeldCredential) =>
    Effect.provideService(GitHubRequestPolicy.PinnedGitHubCredential, {
      host,
      token: held.token,
      credentialFingerprint: held.fingerprint,
      ...(held.source === undefined ? {} : { source: held.source }),
    });

  const readAs = Effect.fn("GitHubActions.read")(function* <A>(
    input: {
      readonly cwd: string;
      readonly host: string;
      readonly operation: string;
      readonly path: string;
      readonly decode: (raw: string) => Result.Result<A, unknown>;
    },
    held: GitHubRequestPolicy.GitHubHeldCredential,
  ) {
    const host = normalizeHost(input.host);
    const key = `${held.fingerprint}\0${host}\0${input.path}`;
    const previous = yield* Cache.get(answers, key);
    const response = yield* api
      .rest({
        host,
        operation: input.operation,
        path: input.path,
        ...(Option.isSome(previous) ? { ifNoneMatch: previous.value.etag } : {}),
      })
      .pipe(asCredential(host, held));
    const quota = quotaOf(response.headers);
    if (response.status === 304 && Option.isSome(previous)) {
      yield* Cache.set(answers, key, previous);
      // The key holds the path, and every path is decoded one way.
      return { value: previous.value.value as A, quota };
    }
    const decoded = input.decode(response.body);
    if (Result.isFailure(decoded) || response.truncated) {
      return yield* new GitHubPullRequestReadError({
        cwd: input.cwd,
        operation: input.operation,
        cause: Result.isFailure(decoded) ? decoded.failure : new Error("The answer was too long."),
      });
    }
    const etag = response.headers["etag"]?.trim();
    yield* etag
      ? Cache.set(answers, key, Option.some({ etag, value: decoded.success }))
      : Cache.invalidate(answers, key);
    return { value: decoded.success, quota };
  });

  // Runs one read as the host's credential, and once more as the user's own when the app sign-in
  // is not installed on the repository.
  const withCredential = Effect.fnUntraced(function* <A, E>(
    host: string,
    use: (held: GitHubRequestPolicy.GitHubHeldCredential) => Effect.Effect<A, E>,
  ) {
    const held = yield* api.credential(host);
    return yield* use(held).pipe(
      Effect.catchIf(
        (error) => held.source === "app" && refusedToApp(error),
        (error) =>
          api.credential(host, { personal: true }).pipe(
            Effect.mapError(() => error),
            Effect.flatMap(use),
          ),
      ),
    );
  });

  const fail = (operation: string) => (error: Parameters<typeof gitHubProviderFailure>[0]) =>
    new PullRequestProviderError({
      provider: definition.kind,
      operation,
      detail: error.message,
      ...gitHubProviderFailure(error),
      cause: error,
    });

  /**
   * The credential that may rerun and cancel runs: the host's own, or else the user's when the
   * app sign-in may not. Each check is a read of the repository, free when unchanged.
   */
  const controller = Effect.fnUntraced(function* (input: {
    readonly cwd: string;
    readonly host: string;
    readonly path: string;
  }) {
    const host = normalizeHost(input.host);
    let quota: ProviderQuota | null = null;
    const may = (held: GitHubRequestPolicy.GitHubHeldCredential) =>
      readAs(
        {
          cwd: input.cwd,
          host,
          operation: "readRepositoryAccess",
          path: `repos/${input.path}`,
          decode: decodeControlAccess,
        },
        held,
      ).pipe(
        Effect.map((read) => {
          quota = read.quota ?? quota;
          return read.value;
        }),
        Effect.catchIf(refusedToApp, () => Effect.succeed(false)),
      );
    const held = yield* api.credential(host);
    if (yield* may(held)) return { held, quota };
    if (held.source === "app") {
      const personal = yield* api.credential(host, { personal: true }).pipe(Effect.option);
      if (Option.isSome(personal) && (yield* may(personal.value))) {
        return { held: personal.value, quota };
      }
    }
    return { held: null, quota };
  });

  const addressed = (operation: string, repository: string) => {
    const path = repositoryPath(repository);
    return path === null
      ? Effect.fail(
          new PullRequestProviderError({
            provider: definition.kind,
            operation,
            reason: "failed",
            detail: "This repository's name is not one GitHub uses.",
          }),
        )
      : Effect.succeed(path);
  };

  return {
    identity: (input) =>
      api.credential(normalizeHost(input.host)).pipe(
        Effect.flatMap(({ fingerprint, source }) =>
          source !== "app"
            ? Effect.succeed(fingerprint)
            : // A read the app is refused is made as the user, so both name the account.
              api.credential(normalizeHost(input.host), { personal: true }).pipe(
                Effect.map((personal) => `${fingerprint}\0${personal.fingerprint}`),
                Effect.orElseSucceed(() => fingerprint),
              ),
        ),
        Effect.mapError(fail("identity")),
      ),
    list: Effect.fn("GitHubActions.list")(function* (input) {
      const operation = "listWorkflowRuns";
      const path = yield* addressed(operation, input.repository);
      const { value, quota } = yield* withCredential(normalizeHost(input.host), (held) =>
        readAs(
          {
            ...input,
            operation,
            path: `repos/${path}/actions/runs?per_page=${RUNS_PER_REPOSITORY}`,
            decode: (raw) => decodeRuns(raw, `https://${normalizeHost(input.host)}/${path}`),
          },
          held,
        ),
      ).pipe(Effect.mapError(fail(operation)));
      return { runs: value, quota };
    }),
    listOfCommit: Effect.fn("GitHubActions.listOfCommit")(function* (input) {
      const operation = "listCommitWorkflowRuns";
      const path = yield* addressed(operation, input.repository);
      if (!/^[0-9a-f]{40}$/.test(input.sha)) {
        return yield* new PullRequestProviderError({
          provider: definition.kind,
          operation,
          reason: "failed",
          detail: "This is not a full commit.",
        });
      }
      const { value, quota } = yield* withCredential(normalizeHost(input.host), (held) =>
        readAs(
          {
            ...input,
            operation,
            path: `repos/${path}/actions/runs?head_sha=${input.sha}&per_page=${RUNS_PER_COMMIT}`,
            decode: (raw) => decodeRuns(raw, `https://${normalizeHost(input.host)}/${path}`),
          },
          held,
        ),
      ).pipe(Effect.mapError(fail(operation)));
      return { runs: value, quota };
    }),
    releases: Effect.fn("GitHubActions.releases")(function* (input) {
      const operation = "listReleases";
      const path = yield* addressed(operation, input.repository);
      const { value, quota } = yield* withCredential(normalizeHost(input.host), (held) =>
        readAs(
          {
            ...input,
            operation,
            path: `repos/${path}/releases?per_page=${RELEASES_PER_REPOSITORY}`,
            decode: (raw) => decodeReleases(raw, `https://${normalizeHost(input.host)}/${path}`),
          },
          held,
        ),
      ).pipe(Effect.mapError(fail(operation)));
      return { releases: value, quota };
    }),
    jobs: Effect.fn("GitHubActions.jobs")(function* (input) {
      const operation = "listWorkflowJobs";
      const path = yield* addressed(operation, input.repository);
      const host = normalizeHost(input.host);
      const runPath = `repos/${path}/actions/runs/${input.runId}/attempts/${input.attempt}/jobs`;
      return yield* withCredential(
        host,
        Effect.fnUntraced(function* (held) {
          const jobs = [];
          for (let page = 1; ; page++) {
            const { value, quota } = yield* readAs(
              {
                ...input,
                operation,
                path: `${runPath}?per_page=${JOBS_PER_PAGE}&page=${page}`,
                decode: (raw) =>
                  decodeJobs(raw, `https://${host}/${path}/actions/runs/${input.runId}`),
              },
              held,
            );
            jobs.push(...value.jobs);
            const more = value.rowCount >= JOBS_PER_PAGE && page * JOBS_PER_PAGE < value.total;
            if (!more || page >= MAX_JOB_PAGES) return { jobs, truncated: more, quota };
          }
        }),
      ).pipe(Effect.mapError(fail(operation)));
    }),
    jobLog: Effect.fn("GitHubActions.jobLog")(function* (input) {
      const operation = "readWorkflowJobLog";
      const path = yield* addressed(operation, input.repository);
      const host = normalizeHost(input.host);
      const jobPath = `repos/${path}/actions/jobs/${input.jobId}`;
      return yield* withCredential(
        host,
        Effect.fnUntraced(function* (held) {
          // Proves this credential may read the job now. Unchanged, it is a 304 and free.
          yield* readAs(
            { ...input, operation, path: jobPath, decode: () => Result.succeed(null) },
            held,
          );
          const key = `${held.fingerprint}\0${host}\0${jobPath}`;
          const known = yield* Cache.get(logs, key);
          if (Option.isSome(known)) return known.value;
          const log = yield* api
            .rest({
              host,
              operation,
              // The log is a redirect to storage; fetch drops the credential when it leaves GitHub.
              path: `${jobPath}/logs`,
              maxResponseBytes: LOG_MAX_BYTES,
              timeout: "60 seconds",
            })
            .pipe(
              asCredential(host, held),
              Effect.map((response) =>
                // A cut log holds its start, and the failure is at the end.
                response.truncated
                  ? { lines: null, truncated: true }
                  : { ...failureLines(response.body), tests: testCounts(response.body) },
              ),
              Effect.catchTags({
                GitHubApiNotFoundError: () => Effect.succeed({ lines: null, truncated: false }),
                // 410 once GitHub has deleted the log.
                GitHubApiResponseError: (error) =>
                  error.status === 410
                    ? Effect.succeed({ lines: null, truncated: false })
                    : Effect.fail(error),
              }),
            );
          // A log GitHub has not finished writing is asked for again.
          if (log.lines !== null) yield* Cache.set(logs, key, Option.some(log));
          return log;
        }),
      ).pipe(Effect.mapError(fail(operation)));
    }),
    access: Effect.fn("GitHubActions.access")(function* (input) {
      const operation = "readRepositoryAccess";
      const path = yield* addressed(operation, input.repository);
      const { held, quota } = yield* controller({ ...input, path }).pipe(
        Effect.mapError(fail(operation)),
      );
      return { canControlRuns: held !== null, quota };
    }),
    control: Effect.fn("GitHubActions.control")(function* (input) {
      const operation = CONTROL_OPERATION[input.control];
      const path = yield* addressed(operation, input.repository);
      const host = normalizeHost(input.host);
      const refuse = (detail: string, reason: "forbidden" | "failed" = "failed") =>
        new PullRequestProviderError({ provider: definition.kind, operation, reason, detail });
      const { held } = yield* controller({ ...input, path }).pipe(Effect.mapError(fail(operation)));
      if (held === null) {
        return yield* refuse(
          "Your GitHub account can't rerun or cancel this repository's runs.",
          "forbidden",
        );
      }
      const runPath = `repos/${path}/actions/runs/${input.runId}`;
      // Read again as the credential that acts: the page may be seconds or hours old.
      const { value: run } = yield* readAs(
        { cwd: input.cwd, host, operation, path: runPath, decode: decodeRunState },
        held,
      ).pipe(Effect.mapError(fail(operation)));
      const refusal = controlRefusal(input, run);
      if (refusal !== null) return yield* refuse(refusal);
      yield* api
        .rest({
          host,
          operation,
          method: "POST",
          path: `${runPath}/${CONTROL_PATH[input.control]}`,
        })
        .pipe(asCredential(host, held), Effect.mapError(fail(operation)));
    }),
  } satisfies ProviderWorkflowRuns;
});

function refusedToApp(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("_tag" in error)) return false;
  if (error._tag === "GitHubApiNotFoundError") return true;
  return error._tag === "GitHubApiResponseError" && "status" in error && error.status === 403;
}

const CONTROL_OPERATION: Record<ActionsRunControl, string> = {
  rerun: "rerunWorkflowRun",
  "rerun-failed": "rerunFailedWorkflowJobs",
  cancel: "cancelWorkflowRun",
};

const CONTROL_PATH: Record<ActionsRunControl, string> = {
  rerun: "rerun",
  "rerun-failed": "rerun-failed-jobs",
  cancel: "cancel",
};

/** Why a control no longer fits the run as GitHub has it now; null when it does. */
export function controlRefusal(
  asked: { readonly attempt: number; readonly control: ActionsRunControl },
  run: { readonly attempt: number; readonly status: string },
): string | null {
  if (run.attempt !== asked.attempt) {
    return "This run has started again since you looked at it. Nothing was changed.";
  }
  const going = run.status === "waiting" || run.status === "running";
  if (asked.control === "cancel") {
    return going ? null : "This run has already ended. Nothing was changed.";
  }
  if (going) return "This run is still going. Nothing was changed.";
  if (asked.control === "rerun-failed" && run.status !== "failed" && run.status !== "cancelled") {
    return "This run has no failed jobs to run again. Nothing was changed.";
  }
  return null;
}
