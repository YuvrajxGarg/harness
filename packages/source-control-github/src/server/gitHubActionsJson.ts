import type {
  ActionsJob,
  ActionsJobTests,
  ActionsRelease,
  ActionsStatus,
} from "@t3tools/contracts";
import type { ProviderWorkflowRun } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const MAX_NAME_LENGTH = 300;
const LOG_LINE_MAX_LENGTH = 1_000;
const LOG_TAIL_LINES = 40;
/** Text is cut to this before anything else looks at it: anyone whose code runs in CI writes it. */
const NAME_INPUT_LENGTH = 4 * MAX_NAME_LENGTH;
const LOG_LINE_INPUT_LENGTH = 4 * LOG_LINE_MAX_LENGTH;

/** Control and invisible characters, and the marks that make text read backwards. */
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * Terminal sequences. `util.stripVTControlCharacters` takes quadratic time on an unfinished one;
 * here each alternative stops at the next ESC, so the whole text is walked at most twice.
 */
const TERMINAL_SEQUENCES =
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;

const clean = (text: string) =>
  text.replace(TERMINAL_SEQUENCES, "").replace(/\t/g, "  ").replace(UNSAFE_CHARACTERS, "");

function cleanName(text: string | null | undefined, fallback: string): string {
  const name = clean((text ?? "").slice(0, NAME_INPUT_LENGTH).replace(/\s+/g, " "))
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return name.length > 0 ? name : fallback;
}

/** GitHub leaves `${{ … }}` unfilled in the names of jobs that never ran. */
const cleanJobName = (text: string | null | undefined, fallback: string) =>
  cleanName(
    (text ?? "")
      .slice(0, NAME_INPUT_LENGTH)
      .split("${{")[0]!
      // The lookbehind keeps a long run inside the name from being tried at every character.
      .replace(/(?<![\s(,/-])[\s(,/-]+$/, ""),
    fallback,
  );

const LOG_TIMESTAMP = /^\p{Cf}?\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/u;
const ERROR_MARK = "##[error]";
/** Longer than any time GitHub writes before a line. */
const LOG_TIMESTAMP_LENGTH = 64;

/** Where the last line that starts with an error mark ends, or the log's end. */
function failureEnd(log: string): number {
  for (
    let at = log.lastIndexOf(ERROR_MARK);
    at !== -1;
    at = at === 0 ? -1 : log.lastIndexOf(ERROR_MARK, at - 1)
  ) {
    const from = Math.max(0, at - LOG_TIMESTAMP_LENGTH);
    const before = log.slice(from, at);
    const newline = before.lastIndexOf("\n");
    if (newline === -1 && from > 0) continue;
    if (before.slice(newline + 1).replace(LOG_TIMESTAMP, "") !== "") continue;
    const end = log.indexOf("\n", at);
    return end === -1 ? log.length : end;
  }
  return log.endsWith("\n") ? log.length - 1 : log.length;
}

/** The lines that end at the failure. Cleanup steps write after it, so the log's end is no use. */
export function failureLines(log: string): {
  readonly lines: ReadonlyArray<string>;
  readonly truncated: boolean;
} {
  const lines: Array<string> = [];
  // Read back from the end, so a huge log costs no more than its tail.
  let end = failureEnd(log);
  while (end >= 0 && lines.length < LOG_TAIL_LINES) {
    const start = end === 0 ? 0 : log.lastIndexOf("\n", end - 1) + 1;
    const line = log
      .slice(start, Math.min(end, start + LOG_LINE_INPUT_LENGTH))
      .replace(/\r$/, "")
      .replace(LOG_TIMESTAMP, "");
    lines.push(
      clean(line)
        .replace(/^##\[(error|warning|notice|group|endgroup|command)\]/, "")
        .slice(0, LOG_LINE_MAX_LENGTH),
    );
    end = start - 1;
  }
  return { lines: lines.toReversed(), truncated: end >= 0 };
}

const MAX_TEST_FILES = 3_000;
const MAX_COUNT = 10_000_000;
/** `✓ [project] path/to/file.test.ts (12 tests | 2 failed) 34ms`, as Vitest prints each file. */
const TEST_FILE_LINE =
  /^\s{0,8}(?:✓|❯|×|↓)\s+(?:[\w@./-]{1,40}\s+)?([^\s()]{1,300}\.(?:test|spec)\.[cm]?[jt]sx?)\s+\(([^()]{1,120})\)/u;
/** `Tests  1179 passed | 1 skipped (1180)`, Vitest's summary. */
// Each part matches characters the next cannot, so a line that fails, fails at once.
const TEST_SUMMARY_LINE = /^\s{0,12}Tests\s{1,12}(\d[^()]{0,200})\(\d{1,9}\)\s{0,4}$/;
const COUNT_PART = /^(\d{1,9}) (tests?|passed|failed|skipped|todo)$/;

function countParts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const part of text.split("|")) {
    const match = COUNT_PART.exec(part.trim());
    if (match === null) continue;
    const kind = match[2]!.startsWith("test") ? "tests" : match[2]!;
    counts.set(kind, Math.min(MAX_COUNT, (counts.get(kind) ?? 0) + Number(match[1])));
  }
  return counts;
}

/**
 * The test counts a job's log printed: one line per test file, then the summary. Only Vitest's
 * format is read; a log in any other format has none, and the job shows without counts.
 */
export function testCounts(log: string): ActionsJobTests | null {
  const files: Array<ActionsJobTests["files"][number]> = [];
  let truncated = false;
  let summary: { passed: number; failed: number; skipped: number } | null = null;
  for (let start = 0; start < log.length;) {
    const newline = log.indexOf("\n", start);
    const end = newline === -1 ? log.length : newline;
    const raw = log.slice(start, Math.min(end, start + LOG_LINE_INPUT_LENGTH));
    start = end + 1;
    // Cheap test first: most lines name no tests.
    if (!raw.includes("test") && !raw.includes("Tests")) continue;
    const line = clean(raw.replace(/\r$/, "").replace(LOG_TIMESTAMP, ""));
    const file = TEST_FILE_LINE.exec(line);
    if (file !== null) {
      const counts = countParts(file[2]!);
      if (!counts.has("tests")) continue;
      if (files.length >= MAX_TEST_FILES) {
        truncated = true;
        continue;
      }
      files.push({
        name: cleanName(file[1], "unnamed").slice(-MAX_NAME_LENGTH),
        tests: counts.get("tests") ?? 0,
        failed: counts.get("failed") ?? 0,
        skipped: (counts.get("skipped") ?? 0) + (counts.get("todo") ?? 0),
      });
      continue;
    }
    const total = TEST_SUMMARY_LINE.exec(line);
    if (total !== null) {
      const counts = countParts(total[1]!);
      // A log may hold several runs; their summaries add up.
      const before: { passed: number; failed: number; skipped: number } = summary ?? {
        passed: 0,
        failed: 0,
        skipped: 0,
      };
      summary = {
        passed: before.passed + (counts.get("passed") ?? 0),
        failed: before.failed + (counts.get("failed") ?? 0),
        skipped: before.skipped + (counts.get("skipped") ?? 0) + (counts.get("todo") ?? 0),
      };
    }
  }
  if (files.length === 0 && summary === null) return null;
  return { files, summary, truncated };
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
  pull_requests: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          number: Schema.Int,
          head: Schema.optional(Schema.Struct({ sha: Schema.String })),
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
          pullRequests: (run.pull_requests ?? []).flatMap((pullRequest) =>
            // GitHub lists what is open on the branch now, which may be newer than the run.
            pullRequest.number > 0 &&
            pullRequest.head?.sha === run.head_sha &&
            pullRequest.base?.repo?.id === repositoryId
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

const MAX_RELEASE_FILES = 100;
const TAG = /^[\w.+/-]{1,200}$/;

const ReleaseRow = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  published_at: NullableString,
  assets: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String, state: NullableString }))),
  ),
});
const decodeReleasePage = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeRelease = Schema.decodeUnknownOption(ReleaseRow);

export function decodeReleases(raw: string, webUrl: string) {
  return Result.map(decodeReleasePage(raw), (page) =>
    page.flatMap((row): ReadonlyArray<ActionsRelease> => {
      const decoded = decodeRelease(row);
      if (Option.isNone(decoded)) return [];
      const release = decoded.value;
      if (!TAG.test(release.tag_name)) return [];
      const publishedAt = time(release.published_at);
      // A release is out only when GitHub says both.
      if (!release.draft && publishedAt === null) return [];
      return [
        {
          tag: release.tag_name,
          state: release.draft ? "draft" : "published",
          // A draft's own page has an address only GitHub knows.
          url: release.draft
            ? `${webUrl}/releases`
            : `${webUrl}/releases/tag/${encodeURIComponent(release.tag_name)}`,
          publishedAt: release.draft ? null : publishedAt,
          files: (release.assets ?? [])
            .slice(0, MAX_RELEASE_FILES)
            .flatMap((file) => (file.state === "uploaded" ? [cleanName(file.name, "File")] : [])),
        },
      ];
    }),
  );
}

const decodeRunRow = Schema.decodeUnknownResult(Schema.fromJsonString(RunRow));

/** One run's attempt and state, read just before it is changed. */
export function decodeRunState(raw: string) {
  return Result.map(decodeRunRow(raw), (run) => ({
    attempt: run.run_attempt ?? 1,
    status: toActionsStatus(run.status, run.conclusion),
  }));
}

const decodeRepositoryRow = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      permissions: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            admin: Schema.optional(Schema.Boolean),
            maintain: Schema.optional(Schema.Boolean),
            push: Schema.optional(Schema.Boolean),
          }),
        ),
      ),
    }),
  ),
);

/** Rerunning and cancelling a run needs write access; GitHub names that `push`. */
export function decodeControlAccess(raw: string) {
  return Result.map(decodeRepositoryRow(raw), ({ permissions }) =>
    permissions == null
      ? false
      : permissions.push === true || permissions.maintain === true || permissions.admin === true,
  );
}
