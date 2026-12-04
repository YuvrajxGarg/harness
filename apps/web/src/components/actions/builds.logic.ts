import type { ActionsJob, ActionsRun } from "@t3tools/contracts";
import type { ReleaseBuildOs } from "@t3tools/shared/leadCards";

import { isUnfinished, jobDuration } from "./actions.logic";

/** Which app a job builds, told from its name alone: `Build win-x64`, `Package (macos-26)`. */
const OS_NAME: Record<ReleaseBuildOs, RegExp> = {
  mac: /(?:^|[^a-z])(?:mac|macos|osx|darwin)(?:[^a-z]|$)/i,
  windows: /(?:^|[^a-z])(?:win|windows)(?:[^a-z]|$)/i,
};
const BUILD_WORD = /(?:^|[^a-z])(?:build|package|bundle|installer|dist|release)/i;
const OTHER_WORK = /(?:^|[^a-z])(?:test|lint|check|verify)/i;

/** The jobs of a run that build the app for one system. A skipped one builds nothing. */
export const buildJobs = (jobs: ReadonlyArray<ActionsJob>, os: ReleaseBuildOs) =>
  jobs.filter(
    ({ name, status }) =>
      status !== "skipped" &&
      OS_NAME[os].test(name) &&
      BUILD_WORD.test(name) &&
      !OTHER_WORK.test(name),
  );

const VERSION_TAG = /^v?\d/;

/** A run someone started to build a release, not a check of a push or a pull request. */
export const isReleaseRun = (run: Pick<ActionsRun, "event" | "branch">) =>
  run.event === "workflow_dispatch" ||
  run.event === "release" ||
  (run.event === "push" && run.branch !== null && VERSION_TAG.test(run.branch));

export type BuildState = "waiting" | "building" | "built" | "failed" | "cancelled";

/** One state for the jobs that build one app: a failure first, then what still runs. */
export function buildStateOf(jobs: ReadonlyArray<ActionsJob>): BuildState {
  const has = (status: ActionsJob["status"]) => jobs.some((job) => job.status === status);
  if (has("failed")) return "failed";
  if (has("running")) return "building";
  if (has("waiting")) return has("passed") ? "building" : "waiting";
  if (has("cancelled")) return "cancelled";
  // Only a pass is a build; GitHub's other endings say nothing about the files.
  return jobs.length > 0 && jobs.every((job) => job.status === "passed") ? "built" : "waiting";
}

/** How long the slowest of the jobs has run. */
export const buildTime = (jobs: ReadonlyArray<ActionsJob>, now: number): number | null =>
  jobs.reduce<number | null>((longest, job) => {
    const time = jobDuration(job, now);
    return time === null ? longest : Math.max(longest ?? 0, time);
  }, null);

const HOUSEKEEPING = /^(?:Set up job|Complete job|Post )/;

/**
 * The steps worth a line. GitHub's own opening and closing steps, and the ones another system's
 * build uses, show only when they are what stopped the job.
 */
export function buildSteps(job: ActionsJob) {
  const stopped = job.status === "failed" || job.status === "cancelled";
  return job.steps.filter(
    (step) =>
      step.status === "failed" ||
      (!HOUSEKEEPING.test(step.name) &&
        (step.status !== "skipped" || (stopped && step.number > lastRun(job)))),
  );
}

const lastRun = (job: ActionsJob) =>
  job.steps.findLast((step) => step.status === "failed" || step.status === "cancelled")?.number ??
  Number.POSITIVE_INFINITY;

export const anyUnfinishedJob = (jobs: ReadonlyArray<ActionsJob> | null) =>
  jobs?.some((job) => isUnfinished(job.status)) ?? false;
