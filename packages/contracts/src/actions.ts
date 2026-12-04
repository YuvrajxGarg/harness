import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/**
 * Names, titles and logs here were written by whoever can push to the repository. The server cleans
 * control characters out of them, and clients show them only as plain text.
 */
export const ActionsStatus = Schema.Literals([
  "waiting",
  "running",
  "passed",
  "failed",
  "cancelled",
  "skipped",
  "neutral",
]);
export type ActionsStatus = typeof ActionsStatus.Type;

/** How a thread was tied to a run: one of its linked pull requests has the run's very commit. */
export const ActionsThreadMatch = Schema.Struct({
  kind: Schema.Literal("commit"),
  number: PositiveInt,
});
export type ActionsThreadMatch = typeof ActionsThreadMatch.Type;

export const ActionsThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  match: ActionsThreadMatch,
});
export type ActionsThread = typeof ActionsThread.Type;

export const ActionsRun = Schema.Struct({
  id: PositiveInt,
  attempt: PositiveInt,
  number: NonNegativeInt,
  projectId: ProjectId,
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  workflowId: NonNegativeInt,
  workflow: Schema.String,
  title: Schema.String,
  event: Schema.String,
  branch: Schema.NullOr(Schema.String),
  headSha: Schema.String,
  status: ActionsStatus,
  url: Schema.String,
  createdAt: IsoDateTime,
  startedAt: IsoDateTime,
  /** Null until the run ends. */
  completedAt: Schema.NullOr(IsoDateTime),
  threads: Schema.Array(ActionsThread),
});
export type ActionsRun = typeof ActionsRun.Type;

export const ActionsRunError = Schema.Struct({
  reason: Schema.Literals(["signed-out", "rate-limited", "no-access", "failed"]),
  detail: Schema.String,
  /** Milliseconds since the epoch, when GitHub said to come back. */
  retryAt: Schema.optionalKey(Schema.Number),
});
export type ActionsRunError = typeof ActionsRunError.Type;

/** One repository of the workspace. `error` may sit beside the runs of an earlier good read. */
export const ActionsRepository = Schema.Struct({
  projectId: ProjectId,
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  /** When GitHub last answered; null when it never has. */
  readAt: Schema.NullOr(Schema.Number),
  error: Schema.NullOr(ActionsRunError),
});
export type ActionsRepository = typeof ActionsRepository.Type;

export const ActionsQuota = Schema.Struct({
  limit: NonNegativeInt,
  remaining: NonNegativeInt,
  resetAt: Schema.Number,
});
export type ActionsQuota = typeof ActionsQuota.Type;

export const ActionsListInput = Schema.Struct({
  /** Read every repository again now, after the Refresh button. */
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type ActionsListInput = typeof ActionsListInput.Type;

export const ActionsListResult = Schema.Struct({
  runs: Schema.Array(ActionsRun),
  repositories: Schema.Array(ActionsRepository),
  quota: Schema.NullOr(ActionsQuota),
});
export type ActionsListResult = typeof ActionsListResult.Type;

export const ActionsRelease = Schema.Struct({
  tag: Schema.String,
  /** Only an account that may write to the repository sees a draft. */
  state: Schema.Literals(["draft", "published"]),
  url: Schema.String,
  publishedAt: Schema.NullOr(IsoDateTime),
  /** Names of its uploaded files. */
  files: Schema.Array(Schema.String),
});
export type ActionsRelease = typeof ActionsRelease.Type;

/** One release card's facts: the runs of the commit it is built from, and the release itself. */
export const ActionsReleaseInput = Schema.Struct({
  host: TrimmedNonEmptyString,
  commit: Schema.optionalKey(
    Schema.Struct({
      repository: TrimmedNonEmptyString,
      sha: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
    }),
  ),
  release: Schema.optionalKey(
    Schema.Struct({ repository: TrimmedNonEmptyString, version: TrimmedNonEmptyString }),
  ),
});
export type ActionsReleaseInput = typeof ActionsReleaseInput.Type;

const ReadState = {
  /** When GitHub last answered; null when it never has. */
  readAt: Schema.NullOr(Schema.Number),
  error: Schema.NullOr(ActionsRunError),
};
export const ActionsReleaseResult = Schema.Struct({
  /** Null when no commit was asked for. Newest run first. */
  commit: Schema.NullOr(Schema.Struct({ runs: Schema.Array(ActionsRun), ...ReadState })),
  /** `found` is null when the newest releases the account can see have no such version. */
  release: Schema.NullOr(Schema.Struct({ found: Schema.NullOr(ActionsRelease), ...ReadState })),
  quota: Schema.NullOr(ActionsQuota),
});
export type ActionsReleaseResult = typeof ActionsReleaseResult.Type;

export const ActionsRunRef = Schema.Struct({
  projectId: ProjectId,
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  runId: PositiveInt,
  attempt: PositiveInt,
});
export type ActionsRunRef = typeof ActionsRunRef.Type;

export const ActionsStep = Schema.Struct({
  number: NonNegativeInt,
  name: Schema.String,
  status: ActionsStatus,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
});
export type ActionsStep = typeof ActionsStep.Type;

export const ActionsJob = Schema.Struct({
  id: PositiveInt,
  name: Schema.String,
  status: ActionsStatus,
  url: Schema.NullOr(Schema.String),
  createdAt: Schema.NullOr(IsoDateTime),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  steps: Schema.Array(ActionsStep),
});
export type ActionsJob = typeof ActionsJob.Type;

export const ActionsJobsResult = Schema.Struct({
  jobs: Schema.Array(ActionsJob),
  /** GitHub has more jobs than were read. */
  truncated: Schema.Boolean,
  quota: Schema.NullOr(ActionsQuota),
});
export type ActionsJobsResult = typeof ActionsJobsResult.Type;

export const ActionsJobLogInput = Schema.Struct({ ...ActionsRunRef.fields, jobId: PositiveInt });
export type ActionsJobLogInput = typeof ActionsJobLogInput.Type;

/** Test counts one CI job's log printed, per file. */
export const ActionsJobTests = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      tests: NonNegativeInt,
      failed: NonNegativeInt,
      skipped: NonNegativeInt,
    }),
  ),
  /** From the summary line; null when the log has none, e.g. the job was cut short. */
  summary: Schema.NullOr(
    Schema.Struct({ passed: NonNegativeInt, failed: NonNegativeInt, skipped: NonNegativeInt }),
  ),
  /** More files were printed than are listed. */
  truncated: Schema.Boolean,
});
export type ActionsJobTests = typeof ActionsJobTests.Type;

export const ActionsJobLogResult = Schema.Struct({
  /** The last lines up to the failure; null when GitHub keeps no log for the job. */
  lines: Schema.NullOr(Schema.Array(Schema.String)),
  /** Earlier lines were left out. */
  truncated: Schema.Boolean,
  /** Test counts the log printed; null when it printed none. Older servers leave it out. */
  tests: Schema.optionalKey(Schema.NullOr(ActionsJobTests)),
});
export type ActionsJobLogResult = typeof ActionsJobLogResult.Type;

/** A repository the Actions page shows, to ask what the account may do there. */
export const ActionsRepositoryRef = Schema.Struct({
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
});
export type ActionsRepositoryRef = typeof ActionsRepositoryRef.Type;

export const ActionsAccessResult = Schema.Struct({
  /** The account may rerun and cancel this repository's runs. */
  canControlRuns: Schema.Boolean,
});
export type ActionsAccessResult = typeof ActionsAccessResult.Type;

/** `rerun-failed` runs the failed and cancelled jobs again, with the jobs that need them. */
export const ActionsRunControl = Schema.Literals(["rerun", "rerun-failed", "cancel"]);
export type ActionsRunControl = typeof ActionsRunControl.Type;

/** `attempt` is the attempt the person saw; a run that has moved on since is left alone. */
export const ActionsControlInput = Schema.Struct({
  ...ActionsRunRef.fields,
  control: ActionsRunControl,
});
export type ActionsControlInput = typeof ActionsControlInput.Type;

/** `results` holds one mark per finished test: `p` passed, `f` failed, `s` skipped, `r` passed after failing in the run before. */
export const ActionsTestFile = Schema.Struct({
  name: Schema.String,
  /** Tests the file holds; null until it is counted. */
  total: Schema.NullOr(NonNegativeInt),
  results: Schema.String,
  durationMs: NonNegativeInt,
});
export type ActionsTestFile = typeof ActionsTestFile.Type;

export const ActionsTestRunStatus = Schema.Literals(["running", "passed", "failed", "interrupted"]);
export type ActionsTestRunStatus = typeof ActionsTestRunStatus.Type;

/** One local test run an agent started, as its reporter wrote it. */
export const ActionsTestRun = Schema.Struct({
  id: Schema.String,
  status: ActionsTestRunStatus,
  startedAt: Schema.Number,
  endedAt: Schema.NullOr(Schema.Number),
  passed: NonNegativeInt,
  failed: NonNegativeInt,
  skipped: NonNegativeInt,
  /** Tests counted so far; null until any file is counted. */
  total: Schema.NullOr(NonNegativeInt),
  /** The reporter stopped writing: the file reached its size limit. */
  capped: Schema.Boolean,
  files: Schema.Array(ActionsTestFile),
  failures: Schema.Array(Schema.Struct({ file: Schema.String, name: Schema.String })),
  /** Tests finished in each second since the start. */
  perSecond: Schema.Array(NonNegativeInt),
});
export type ActionsTestRun = typeof ActionsTestRun.Type;

export const ActionsTestThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  /** Grows with every event read; ask with it to skip an unchanged answer. */
  version: NonNegativeInt,
  /** Oldest first, at most two. Null when unchanged since the version asked with. */
  runs: Schema.NullOr(Schema.Array(ActionsTestRun)),
});
export type ActionsTestThread = typeof ActionsTestThread.Type;

export const ActionsTestsInput = Schema.Struct({
  /** Only these threads; every thread with recent tests when left out. */
  threadIds: Schema.optionalKey(Schema.Array(ThreadId).check(Schema.isMaxLength(20))),
  /** Versions the client already holds, by thread id. */
  known: Schema.optionalKey(Schema.Record(Schema.String, NonNegativeInt)),
});
export type ActionsTestsInput = typeof ActionsTestsInput.Type;

export const ActionsTestsResult = Schema.Struct({
  threads: Schema.Array(ActionsTestThread),
  /** The server's clock, for elapsed times. */
  at: Schema.Number,
});
export type ActionsTestsResult = typeof ActionsTestsResult.Type;

export class ActionsReadError extends Schema.TaggedError<ActionsReadError>()("ActionsReadError", {
  operation: Schema.String,
  reason: Schema.Literals(["signed-out", "rate-limited", "no-access", "failed"]),
  detail: Schema.String,
  retryAt: Schema.optionalKey(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
