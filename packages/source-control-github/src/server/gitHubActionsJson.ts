import type { ActionsJob, ActionsStatus } from "@t3tools/contracts";
import type { ProviderWorkflowRun } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as NodeUtil from "node:util";

const MAX_NAME_LENGTH = 300;
const LOG_LINE_MAX_LENGTH = 1_000;
const LOG_TAIL_LINES = 40;

/** Control and invisible characters, and the marks that make text read backwards. */
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const clean = (text: string) =>
  NodeUtil.stripVTControlCharacters(text).replace(/\t/g, "  ").replace(UNSAFE_CHARACTERS, "");

function cleanName(text: string | null | undefined, fallback: string): string {
  const name = clean((text ?? "").replace(/\s+/g, " "))
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return name.length > 0 ? name : fallback;
}

/** GitHub leaves `${{ … }}` unfilled in the names of jobs that never ran. */
const cleanJobName = (text: string | null | undefined, fallback: string) =>
  cleanName((text ?? "").split("${{")[0]!.replace(/[\s(,/-]+$/, ""), fallback);

const LOG_TIMESTAMP = /^\p{Cf}?\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/u;

/** The lines that end at the failure. Cleanup steps write after it, so the log's end is no use. */
export function failureLines(log: string): {
  readonly lines: ReadonlyArray<string>;
  readonly truncated: boolean;
} {
  const all = log.replace(/\r?\n$/, "").split(/\r?\n/);
  const isError = (line: string) => line.replace(LOG_TIMESTAMP, "").startsWith("##[error]");
  const lastError = all.findLastIndex(isError);
  const upTo = lastError === -1 ? all : all.slice(0, lastError + 1);
  return {
    lines: upTo.slice(-LOG_TAIL_LINES).map((line) =>
      clean(line.replace(LOG_TIMESTAMP, ""))
        .replace(/^##\[(error|warning|notice|group|endgroup|command)\]/, "")
        .slice(0, LOG_LINE_MAX_LENGTH),
    ),
    truncated: upTo.length > LOG_TAIL_LINES,
  };
}

export function toActionsStatus(
  status: string | null | undefined,
  conclusion: string | null | undefined,
): ActionsStatus {
  if (status === "in_progress") return "running";
  if (status !== "completed") return "waiting";
  switch (conclusion) {
    case "success":
      return "passed";
    case "failure":
    case "timed_out":
    case "startup_failure":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "skipped";
    default:
      return "neutral";
  }
}

const NullableString = Schema.optional(Schema.NullOr(Schema.String));
const Id = Schema.Int.check(Schema.isGreaterThan(0));
const Repository = Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Int })));

const RunRow = Schema.Struct({
  id: Id,
  run_attempt: Schema.optional(Schema.NullOr(Id)),
  run_number: Schema.optional(Schema.NullOr(Schema.Int)),
  workflow_id: Schema.optional(Schema.NullOr(Schema.Int)),
  name: NullableString,
  display_title: NullableString,
  event: NullableString,
  head_branch: NullableString,
  head_sha: Schema.String,
  status: NullableString,
  conclusion: NullableString,
  created_at: Schema.String,
  run_started_at: NullableString,
  updated_at: NullableString,
  repository: Repository,
  head_repository: Repository,
  pull_requests: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          number: Schema.Int,
          base: Schema.optional(Schema.Struct({ repo: Repository })),
        }),
      ),
    ),
  ),
});

const StepRow = Schema.Struct({
  number: Schema.Int,
  name: NullableString,
  status: NullableString,
  conclusion: NullableString,
  started_at: NullableString,
  completed_at: NullableString,
});

const JobRow = Schema.Struct({
  id: Id,
  name: NullableString,
  status: NullableString,
  conclusion: NullableString,
  created_at: NullableString,
  started_at: NullableString,
  completed_at: NullableString,
  steps: Schema.optional(Schema.NullOr(Schema.Array(StepRow))),
});

const decodeRunPage = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Struct({ workflow_runs: Schema.Array(Schema.Unknown) })),
);
const decodeJobPage = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({ total_count: Schema.Int, jobs: Schema.Array(Schema.Unknown) }),
  ),
);
const decodeRun = Schema.decodeUnknownOption(RunRow);
const decodeJob = Schema.decodeUnknownOption(JobRow);

/** GitHub writes 0001-01-01 for a time it does not have. */
function time(value: string | null | undefined): string | null {
  if (value == null) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && at > 0 ? value : null;
}

export function decodeRuns(raw: string, webUrl: string) {
  return Result.map(decodeRunPage(raw), (page) =>
    page.workflow_runs.flatMap((row): ReadonlyArray<ProviderWorkflowRun> => {
      const decoded = decodeRun(row);
      if (Option.isNone(decoded)) return [];
      const run = decoded.value;
      const createdAt = time(run.created_at);
      if (createdAt === null) return [];
      const status = toActionsStatus(run.status, run.conclusion);
      const repositoryId = run.repository?.id;
      const branch = run.head_branch == null ? "" : cleanName(run.head_branch, "");
      return [
        {
          id: run.id,
          attempt: run.run_attempt ?? 1,
          number: Math.max(0, run.run_number ?? 0),
          workflowId: Math.max(0, run.workflow_id ?? 0),
          workflow: cleanName(run.name, "Workflow"),
          title: cleanName(run.display_title ?? run.name, `Run ${run.id}`),
          event: cleanName(run.event, "unknown"),
          branch: branch.length > 0 ? branch : null,
          headSha: /^[0-9a-f]{40,64}$/.test(run.head_sha) ? run.head_sha : "",
          status,
          // Built here: a link the host sent could point anywhere.
          url: `${webUrl}/actions/runs/${run.id}`,
          createdAt,
          startedAt: time(run.run_started_at) ?? createdAt,
          completedAt: run.status === "completed" ? time(run.updated_at) : null,
          fromFork: repositoryId === undefined || run.head_repository?.id !== repositoryId,
          pullRequests: (run.pull_requests ?? []).flatMap((pullRequest) =>
            pullRequest.number > 0 && pullRequest.base?.repo?.id === repositoryId
              ? [pullRequest.number]
              : [],
          ),
        },
      ];
    }),
  );
}

export function decodeJobs(raw: string, runUrl: string) {
  return Result.map(decodeJobPage(raw), (page) => ({
    total: page.total_count,
    rowCount: page.jobs.length,
    jobs: page.jobs.flatMap((row): ReadonlyArray<ActionsJob> => {
      const decoded = decodeJob(row);
      if (Option.isNone(decoded)) return [];
      const job = decoded.value;
      const status = toActionsStatus(job.status, job.conclusion);
      // GitHub gives a job that has not started, or was skipped, start times that mean nothing.
      const ran = status !== "waiting" && status !== "skipped";
      const startedAt = ran ? time(job.started_at) : null;
      return [
        {
          id: job.id,
          name: cleanJobName(job.name, `Job ${job.id}`),
          status,
          url: `${runUrl}/job/${job.id}`,
          createdAt: time(job.created_at),
          startedAt,
          completedAt: ran && status !== "running" ? time(job.completed_at) : null,
          steps: (job.steps ?? []).map((step) => ({
            number: Math.max(0, step.number),
            name: cleanName(step.name, `Step ${step.number}`),
            status: toActionsStatus(step.status, step.conclusion),
            startedAt: time(step.started_at),
            completedAt: time(step.completed_at),
          })),
        },
      ];
    }),
  }));
}
