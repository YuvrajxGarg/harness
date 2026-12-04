import type {
  ActionsJob,
  ActionsQuota,
  ActionsRepository,
  ActionsRun,
  ActionsStatus,
  ActionsStep,
  ActionsThread,
  EnvironmentId,
} from "@t3tools/contracts";

import type { ActionsAnswer, ActionsRunTarget } from "~/state/actions";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LIST_POLL_MS = 15 * SECOND;
const JOBS_POLL_MS = 10 * SECOND;
const SLOW_POLL_MS = MINUTE;
/** A run that still waits after a day is stuck on an approval or a missing runner. */
const STUCK_AFTER_MS = 24 * 60 * MINUTE;
const LOW_QUOTA = 1_000;
const MAX_OTHER_LIVE_RUNS = 3;

export const ACTIONS_STATUS_FILTERS = ["running", "failed", "passed", "cancelled"] as const;
export type ActionsStatusFilter = (typeof ACTIONS_STATUS_FILTERS)[number];

export interface ActionsFilters {
  readonly repository?: string | undefined;
  readonly branch?: string | undefined;
  readonly status?: ActionsStatusFilter | undefined;
  /** A thread key, or `none` for runs VZN knows no thread for. */
  readonly thread?: string | undefined;
}
export const NO_THREAD = "none";

export interface PageThread extends ActionsThread {
  readonly environmentId: EnvironmentId;
}
export interface PageRun extends Omit<ActionsRun, "threads"> {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<PageThread>;
}

const threadFilterKey = (thread: PageThread) => `${thread.environmentId}:${thread.threadId}`;

const runKey = (run: Pick<ActionsRun, "host" | "repository" | "id">) =>
  `${run.host}/${run.repository}/${run.id}`.toLowerCase();

const textOf = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;

export interface ActionsSearch extends ActionsFilters {
  readonly run?: string | undefined;
  /** The agents' local tests instead of GitHub's runs. */
  readonly view?: "tests" | undefined;
  /** The one thread whose tests show, by environment and thread id. */
  readonly tests?: string | undefined;
  /** Tests grouped by folder instead of one row per file. */
  readonly group?: "folders" | undefined;
}

export function validateActionsSearch(raw: Record<string, unknown>): ActionsSearch {
  return {
    repository: textOf(raw.repository, 300),
    branch: textOf(raw.branch, 300),
    status: ACTIONS_STATUS_FILTERS.find((status) => status === raw.status),
    thread: textOf(raw.thread, 300),
    run: textOf(raw.run, 500),
    view: raw.view === "tests" ? "tests" : undefined,
    // A crew thread's id runs up to 512 characters, after its environment's.
    tests: textOf(raw.tests, 640),
    group: raw.group === "folders" ? "folders" : undefined,
  };
}

/** One list over every environment. A run two of them read is shown once, with both's threads. */
export function mergeRuns(answers: ReadonlyArray<ActionsAnswer>): ReadonlyArray<PageRun> {
  const runs = new Map<string, PageRun>();
  for (const { environmentId, data } of answers) {
    for (const run of data?.runs ?? []) {
      const key = runKey(run);
      const threads = run.threads.map((thread) => ({ ...thread, environmentId }));
      const seen = runs.get(key);
      runs.set(
        key,
        seen === undefined
          ? { ...run, key, environmentId, threads }
          : { ...seen, threads: [...seen.threads, ...threads] },
      );
    }
  }
  return [...runs.values()].toSorted(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
  );
}

export const isUnfinished = (status: ActionsStatus) => status === "waiting" || status === "running";

const statusGroup = (status: ActionsStatus): ActionsStatusFilter | "other" =>
  isUnfinished(status)
    ? "running"
    : status === "failed" || status === "passed" || status === "cancelled"
      ? status
      : "other";

export const filterRuns = (runs: ReadonlyArray<PageRun>, filters: ActionsFilters) =>
  runs.filter(
    (run) =>
      (filters.repository === undefined || run.repository === filters.repository) &&
      (filters.branch === undefined || run.branch === filters.branch) &&
      (filters.status === undefined || statusGroup(run.status) === filters.status) &&
      (filters.thread === undefined ||
        (filters.thread === NO_THREAD
          ? run.threads.length === 0
          : run.threads.some((thread) => threadFilterKey(thread) === filters.thread))),
  );

export type RunGroupKind = "running" | "failed" | "finished";

export function groupRuns(runs: ReadonlyArray<PageRun>) {
  const of = (kind: RunGroupKind) =>
    runs.filter((run) => {
      const group = statusGroup(run.status);
      return kind === "finished" ? group !== "running" && group !== "failed" : group === kind;
    });
  return (["running", "failed", "finished"] as const)
    .map((kind) => ({ kind, runs: of(kind) }))
    .filter((group) => group.runs.length > 0);
}

/** The choices of each filter. A chosen value stays listed so it can be taken off. */
export function filterChoices(runs: ReadonlyArray<PageRun>, filters: ActionsFilters) {
  const inRepository =
    filters.repository === undefined
      ? runs
      : runs.filter((run) => run.repository === filters.repository);
  const unique = (values: ReadonlyArray<string | null>, chosen: string | undefined) => [
    ...new Set([
      ...(chosen === undefined ? [] : [chosen]),
      ...values.filter((value) => value !== null),
    ]),
  ];
  const threads = new Map<string, string>();
  for (const run of runs) {
    for (const thread of run.threads) threads.set(threadFilterKey(thread), thread.title);
  }
  return {
    repositories: unique(
      runs.map((run) => run.repository),
      filters.repository,
    ).toSorted(),
    branches: unique(
      inRepository.map((run) => run.branch),
      filters.branch,
    ),
    threads: [...threads].map(([key, title]) => ({ key, title })),
  };
}

export const runTarget = (run: PageRun): ActionsRunTarget => ({
  environmentId: run.environmentId,
  input: {
    projectId: run.projectId,
    host: run.host,
    repository: run.repository,
    runId: run.id,
    attempt: run.attempt,
  },
});

export const isLive = (run: Pick<ActionsRun, "status" | "startedAt">, now: number) =>
  isUnfinished(run.status) && now - Date.parse(run.startedAt) < STUCK_AFTER_MS;

/** The runs whose jobs are read again and again: the open one and a few others. */
export function liveRuns(
  runs: ReadonlyArray<PageRun>,
  selected: PageRun | null,
  now: number,
): ReadonlyArray<PageRun> {
  return [
    ...(selected !== null && isLive(selected, now) ? [selected] : []),
    ...runs
      .filter((run) => run.key !== selected?.key && run.status === "running" && isLive(run, now))
      .slice(0, MAX_OTHER_LIVE_RUNS),
  ];
}

export interface PollInput {
  readonly visible: boolean;
  readonly live: boolean;
  readonly now: number;
  readonly quota: ActionsQuota | null;
  /** The latest time GitHub told any repository to come back. */
  readonly retryAt: number | null;
}

/** How long until the next read, or null for none: hidden, or nothing is running. */
export function pollDelay(kind: "list" | "jobs", input: PollInput): number | null {
  if (!input.visible || !input.live) return null;
  if (input.retryAt !== null && input.retryAt > input.now) {
    return Math.max(input.retryAt - input.now, SECOND);
  }
  const pace = kind === "list" ? LIST_POLL_MS : JOBS_POLL_MS;
  return isLowQuota(input.quota, input.now) ? Math.max(pace, SLOW_POLL_MS) : pace;
}

export const isLowQuota = (quota: ActionsQuota | null, now: number) =>
  quota !== null && quota.remaining < LOW_QUOTA && quota.resetAt > now;

export function lowestQuota(
  answers: ReadonlyArray<ActionsAnswer>,
  now: number,
): ActionsQuota | null {
  return answers.reduce<ActionsQuota | null>((lowest, { data }) => {
    const quota = data?.quota ?? null;
    return quota !== null &&
      quota.resetAt > now &&
      (lowest === null || quota.remaining < lowest.remaining)
      ? quota
      : lowest;
  }, null);
}

export interface RepositoryProblem extends ActionsRepository {
  readonly error: NonNullable<ActionsRepository["error"]>;
}

export function repositoryProblems(answers: ReadonlyArray<ActionsAnswer>) {
  return answers.flatMap(({ data }) =>
    (data?.repositories ?? []).filter(
      (repository): repository is RepositoryProblem => repository.error !== null,
    ),
  );
}

/** When reading may start again, if every repository with a problem is waiting on GitHub's limit. */
export function rateLimitEnd(answers: ReadonlyArray<ActionsAnswer>): number | null {
  const limited = repositoryProblems(answers).filter(
    ({ error }) => error.reason === "rate-limited",
  );
  return limited.length === 0
    ? null
    : limited.reduce((latest, { error }) => Math.max(latest, error.retryAt ?? 0), 0);
}

/** The page's whole state when no run can be shown, or null when some can. */
export function emptyReason(
  answers: ReadonlyArray<ActionsAnswer>,
  runs: ReadonlyArray<PageRun>,
):
  | "loading"
  | "failed"
  | "signed-out"
  | "rate-limited"
  | "no-access"
  | "no-repositories"
  | "no-runs"
  | null {
  if (runs.length > 0) return null;
  if (answers.some(({ data, isPending }) => data === null && isPending)) return "loading";
  if (answers.every(({ data }) => data === null)) return "failed";
  const repositories = answers.flatMap(({ data }) => data?.repositories ?? []);
  if (repositories.length === 0) {
    return answers.some(({ error }) => error !== null) ? "failed" : "no-repositories";
  }
  const reasons = new Set(repositories.map(({ error }) => error?.reason ?? "fine"));
  if (reasons.has("fine")) return "no-runs";
  if (reasons.has("signed-out")) return "signed-out";
  if (reasons.has("rate-limited")) return "rate-limited";
  return reasons.has("failed") ? "failed" : "no-access";
}

export function runDuration(run: Pick<ActionsRun, "startedAt" | "completedAt">, now: number) {
  const end = run.completedAt === null ? now : Date.parse(run.completedAt);
  return Math.max(0, end - Date.parse(run.startedAt));
}

/** The last passed run of the same workflow before this one, to guess how long it will take. */
export function estimateSource(
  runs: ReadonlyArray<PageRun>,
  run: PageRun,
  now: number,
): PageRun | null {
  if (!isLive(run, now)) return null;
  return (
    runs.find(
      (other) =>
        other.key !== run.key &&
        other.environmentId === run.environmentId &&
        other.host === run.host &&
        other.repository === run.repository &&
        other.workflowId === run.workflowId &&
        other.event === run.event &&
        other.status === "passed" &&
        // A rerun's time leaves out the jobs that had already passed.
        other.attempt === 1,
    ) ?? null
  );
}

export function timeLeft(run: PageRun, source: PageRun | null, now: number): number | null {
  if (source === null || run.status !== "running") return null;
  const left = runDuration(source, now) - runDuration(run, now);
  return left > 0 ? left : null;
}

const SETUP_STEP =
  /^(set ?up|checkout|install|cache|restore|initialize|pull|start containers|run actions\/(checkout|setup|cache))/i;

/** When a job's own work began: after the first steps that only prepare the machine. */
function setupEnd(job: ActionsJob): number | null {
  let end: number | null = null;
  for (const step of job.steps) {
    if (!SETUP_STEP.test(step.name) || step.completedAt === null) break;
    end = Date.parse(step.completedAt);
  }
  return end;
}

export interface JobBar {
  readonly job: ActionsJob;
  /** Percentages of the time line; null for a job that has no time on it. */
  readonly bar: {
    readonly left: number;
    readonly width: number;
    readonly setup: number;
    readonly estimate: number;
  } | null;
  readonly durationMs: number | null;
}

export interface JobMap {
  readonly totalMs: number;
  readonly groups: ReadonlyArray<{
    readonly name: string | null;
    readonly failed: boolean;
    readonly bars: ReadonlyArray<JobBar>;
  }>;
}

const jobBase = (name: string) => /^(.+?) \([^()]+\)$/.exec(name)?.[1] ?? null;

/** Jobs on one time line, failures first, and the parts of a split job together. */
export function jobMap(input: {
  readonly run: Pick<ActionsRun, "startedAt" | "completedAt" | "status">;
  readonly jobs: ReadonlyArray<ActionsJob>;
  readonly estimates?: ReadonlyArray<ActionsJob> | undefined;
  readonly now: number;
}): JobMap {
  const origin = Date.parse(input.run.startedAt);
  const expected = new Map(
    (input.estimates ?? []).map((job) => [job.name, jobDuration(job, input.now)] as const),
  );
  const timed = input.jobs.map((job) => {
    const start = job.startedAt === null ? null : Date.parse(job.startedAt);
    const end =
      start === null
        ? null
        : job.completedAt === null
          ? Math.max(start, input.now)
          : Date.parse(job.completedAt);
    // A job kept from an earlier attempt ended before this one began.
    const onLine = start !== null && end !== null && end >= origin;
    const guess = job.status === "running" ? (expected.get(job.name) ?? null) : null;
    return {
      job,
      start: onLine ? Math.max(start, origin) : null,
      end: onLine ? end : null,
      guessedEnd: onLine && guess !== null && start + guess > end ? start + guess : end,
    };
  });
  const last = timed.reduce(
    (latest, { end, guessedEnd }) => (end === null ? latest : Math.max(latest, guessedEnd ?? end)),
    origin,
  );
  const totalMs = Math.max(30 * SECOND, (last - origin) * 1.02);
  const percent = (ms: number) => (ms / totalMs) * 100;
  const bars = timed.map(({ job, start, end, guessedEnd }): JobBar => {
    if (start === null || end === null) return { job, bar: null, durationMs: null };
    const ready = setupEnd(job);
    return {
      job,
      bar: {
        left: percent(start - origin),
        width: Math.max(0.4, percent(end - start)),
        setup:
          ready === null || end === start
            ? 0
            : Math.min(100, Math.max(0, ((ready - start) / (end - start)) * 100)),
        estimate: guessedEnd === null ? 0 : Math.max(0, percent(guessedEnd - end)),
      },
      durationMs: end - start,
    };
  });
  // In a cancelled run the failures are only what the cancel stopped.
  const failed =
    input.run.status === "cancelled" ? [] : bars.filter(({ job }) => job.status === "failed");
  const rest = bars.filter((bar) => !failed.includes(bar));
  const counts = new Map<string, number>();
  for (const { job } of rest) {
    const base = jobBase(job.name);
    if (base !== null) counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const groups = new Map<string | null, Array<JobBar>>([[null, []]]);
  for (const bar of rest) {
    const base = jobBase(bar.job.name);
    const name = base !== null && (counts.get(base) ?? 0) >= 2 ? base : null;
    groups.set(name, [...(groups.get(name) ?? []), bar]);
  }
  return {
    totalMs,
    groups: [
      ...(failed.length === 0 ? [] : [{ name: null, failed: true, bars: failed }]),
      ...[...groups]
        .filter(([, members]) => members.length > 0)
        .map(([name, members]) => ({ name, failed: false, bars: members })),
    ],
  };
}

export const jobDuration = (job: ActionsJob, now: number): number | null =>
  job.startedAt === null
    ? null
    : Math.max(
        0,
        (job.completedAt === null ? now : Date.parse(job.completedAt)) - Date.parse(job.startedAt),
      );

export const stepDuration = (step: ActionsStep, now: number): number | null =>
  step.startedAt === null || (step.completedAt === null && step.status !== "running")
    ? null
    : Math.max(
        0,
        (step.completedAt === null ? now : Date.parse(step.completedAt)) -
          Date.parse(step.startedAt),
      );

export const failedStep = (job: ActionsJob) =>
  job.steps.find((step) => step.status === "failed") ?? null;

export const failedJobs = (run: Pick<ActionsRun, "status">, jobs: ReadonlyArray<ActionsJob>) =>
  run.status === "cancelled" ? [] : jobs.filter((job) => job.status === "failed");

export const countJobs = (jobs: ReadonlyArray<ActionsJob>) => {
  const of = (status: ActionsStatus) => jobs.filter((job) => job.status === status).length;
  return {
    passed: of("passed"),
    failed: of("failed"),
    running: of("running"),
    waiting: of("waiting"),
    cancelled: of("cancelled"),
    skipped: of("skipped"),
  };
};

/** A link an environment sent, only when it is a plain web address. */
export const webLink = (url: string | null): string | null =>
  url !== null && /^https:\/\/[^\s]+$/.test(url) ? url : null;

/** `m:ss` for the time line. */
export function clockLabel(ms: number): string {
  const seconds = Math.round(ms / SECOND);
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
