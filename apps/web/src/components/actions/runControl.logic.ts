import type { ActionsJob, ActionsRun, ActionsRunControl } from "@t3tools/contracts";

import { isUnfinished } from "./actions.logic";
import { isReleaseRun } from "./builds.logic";

const MAIN_BRANCH = /^(?:main|master)$/;

/**
 * What a release has to do with a run: `builds` makes the release's files, `checks` is main's own
 * run, which a release of its commit waits on, and `none` is anything else.
 */
export type ReleaseRole = "builds" | "checks" | "none";

export function releaseRole(run: Pick<ActionsRun, "event" | "branch">): ReleaseRole {
  if (isReleaseRun(run)) return "builds";
  return run.event === "push" && run.branch !== null && MAIN_BRANCH.test(run.branch)
    ? "checks"
    : "none";
}

const rerunnable = (job: ActionsJob) => job.status === "failed" || job.status === "cancelled";

/** The controls that fit the run as the page has it now. GitHub is asked again before any acts. */
export function runControls(
  run: Pick<ActionsRun, "status">,
  jobs: ReadonlyArray<ActionsJob> | null,
): ReadonlyArray<ActionsRunControl> {
  if (isUnfinished(run.status)) return ["cancel"];
  const failedPart =
    (run.status === "failed" || run.status === "cancelled") &&
    // Until the jobs are read, the run's own state says there is something to run again.
    (jobs === null || jobs.some(rerunnable));
  return failedPart ? ["rerun-failed", "rerun"] : ["rerun"];
}

export interface ControlPlan {
  readonly control: ActionsRunControl;
  /** Jobs that stop (cancel) or run again (rerun); null while the jobs are unread. */
  readonly jobs: ReadonlyArray<ActionsJob> | null;
  readonly running: number;
  readonly waiting: number;
  /** Jobs that keep their results. */
  readonly kept: number;
  readonly nextAttempt: number;
  readonly release: ReleaseRole;
  /** Rerunning a release run can build and upload its files again. */
  readonly strongWarning: boolean;
}

export function controlPlan(
  run: Pick<ActionsRun, "status" | "event" | "branch" | "attempt">,
  jobs: ReadonlyArray<ActionsJob> | null,
  control: ActionsRunControl,
): ControlPlan {
  const release = releaseRole(run);
  const touched =
    jobs === null
      ? null
      : control === "cancel"
        ? jobs.filter((job) => isUnfinished(job.status))
        : control === "rerun-failed"
          ? jobs.filter(rerunnable)
          : jobs.filter((job) => job.status !== "skipped");
  return {
    control,
    jobs: touched,
    running: touched?.filter((job) => job.status === "running").length ?? 0,
    waiting: touched?.filter((job) => job.status === "waiting").length ?? 0,
    kept: jobs === null || touched === null ? 0 : jobs.length - touched.length,
    nextAttempt: run.attempt + 1,
    release,
    strongWarning: control !== "cancel" && release === "builds",
  };
}

/**
 * A cancelled run's jobs as they are shown: GitHub calls a job "failure" when the cancel stopped
 * the jobs it was waiting on, so in such a run nothing is shown as failed.
 */
export function jobsAsShown(
  run: Pick<ActionsRun, "status">,
  jobs: ReadonlyArray<ActionsJob>,
): ReadonlyArray<ActionsJob> {
  if (run.status !== "cancelled") return jobs;
  return jobs.map((job) =>
    job.status !== "failed" && !job.steps.some((step) => step.status === "failed")
      ? job
      : {
          ...job,
          status: job.status === "failed" ? "cancelled" : job.status,
          steps: job.steps.map((step) =>
            step.status === "failed" ? { ...step, status: "cancelled" } : step,
          ),
        },
  );
}

/** Up to `max` names, for a sentence that says which jobs. */
export function someNames(jobs: ReadonlyArray<ActionsJob>, max = 3) {
  return {
    names: jobs.slice(0, max).map((job) => job.name),
    more: Math.max(0, jobs.length - max),
  };
}
