import type { ActionsJob, ActionsRelease, ActionsRun } from "@t3tools/contracts";
import {
  gitHubLinkTarget,
  RELEASE_BUILD_OS,
  releaseCommit,
  type ReleaseBuild,
  type ReleaseBuildOs,
  type ReleaseCard,
  type ReleaseStepId,
} from "@t3tools/shared/leadCards";

import {
  buildJobs,
  buildStateOf,
  buildTime,
  isReleaseRun,
  type BuildState,
} from "../actions/builds.logic";
import type { ChecksState, StepStatus } from "./liveCardState";

/**
 * A release card's facts. What GitHub says of the release's own commit and of the release itself is
 * live and wins; everything else is the agent's word, shown as that and never in a result color.
 */

const MAX_CHECK_RUNS = 4;
const MAX_BUILD_RUNS = 3;
const MAIN_BRANCHES = new Set(["main", "master"]);

const plainVersion = (version: string) => version.replace(/^v/, "");

/** The repository whose releases page the card's newest such link names. */
const releasesRepository = (cards: ReadonlyArray<ReleaseCard>) =>
  cards
    .flatMap((card) => {
      const link = card.link === undefined ? null : gitHubLinkTarget(card.link);
      return link?.kind === "release" || link?.kind === "releases" ? [link.repo] : [];
    })
    .at(-1);

/** What to ask GitHub for a release, from its cards, oldest first; null when none names it. */
export function releaseQuestion(cards: ReadonlyArray<ReleaseCard>) {
  const card = carriedRelease(cards);
  if (card === null) return null;
  const commit = releaseCommit(card);
  const repository =
    releasesRepository(cards) ??
    commit?.repository ??
    (card.pr === undefined ? undefined : gitHubLinkTarget(card.pr)?.repo);
  if (repository === undefined) return null;
  return {
    host: "github.com",
    ...(commit === null ? {} : { commit }),
    release: { repository, version: plainVersion(card.version) },
  };
}

/** The newest run of each workflow that main's push started on the commit. */
export function mainCheckRuns<Run extends ActionsRun>(runs: ReadonlyArray<Run>) {
  const seen = new Set<number>();
  return runs
    .filter((run) => {
      const own = run.event === "push" && run.branch !== null && MAIN_BRANCHES.has(run.branch);
      if (!own || seen.has(run.workflowId)) return false;
      seen.add(run.workflowId);
      return true;
    })
    .slice(0, MAX_CHECK_RUNS);
}

export const releaseBuildRuns = <Run extends ActionsRun>(runs: ReadonlyArray<Run>) =>
  runs.filter(isReleaseRun).slice(0, MAX_BUILD_RUNS);

export type ReleaseChecks =
  | ChecksState
  | { readonly kind: "none" }
  | { readonly kind: "cancelled" };

type JobsOf = (run: ActionsRun) => ReadonlyArray<ActionsJob> | null;

/** Main's own checks on the release commit. */
export function releaseChecks(runs: ReadonlyArray<ActionsRun>, jobsOf: JobsOf): ReleaseChecks {
  if (runs.length === 0) return { kind: "none" };
  const read = runs.map(jobsOf);
  const jobs = read.every((each) => each !== null)
    ? read.flatMap((each) => each ?? []).filter((job) => job.status !== "skipped")
    : [];
  const count = (...statuses: ReadonlyArray<ActionsJob["status"]>) =>
    jobs.filter((job) => statuses.includes(job.status)).length;
  const counts =
    jobs.length === 0
      ? null
      : {
          passed: count("passed", "neutral"),
          failed: count("failed", "cancelled"),
          running: count("running", "waiting"),
          total: jobs.length,
        };
  const has = (status: ActionsRun["status"]) => runs.some((run) => run.status === status);
  const unfinished = has("running") || has("waiting");
  if (has("failed") || (unfinished && count("failed") > 0 && !has("cancelled"))) {
    return {
      kind: "failing",
      counts: counts !== null && counts.failed > 0 ? counts : null,
      failedName: jobs.find((job) => job.status === "failed")?.name ?? null,
    };
  }
  if (has("cancelled")) return { kind: "cancelled" };
  if (unfinished) return { kind: "running", counts: counts?.failed === 0 ? counts : null };
  if (!has("passed")) return { kind: "unknown" };
  return { kind: "passing", counts: counts?.passed === counts?.total ? counts : null };
}

/** An app's installer among a release's files. */
const FILE_NAME: Record<ReleaseBuildOs, RegExp> = {
  mac: /\.(?:dmg|pkg)$/i,
  windows: /\.(?:exe|msi|msix)$/i,
};

export interface ReleaseBuildView {
  readonly os: ReleaseBuildOs;
  readonly state: BuildState;
  /** `run` and `file` are GitHub's own; `none` is nobody's word yet. */
  readonly source: "run" | "file" | "reported" | "none";
  readonly run: ActionsRun | null;
  readonly jobs: ReadonlyArray<ActionsJob>;
  readonly reported: ReleaseBuild | null;
}

const RELEASE_WORKFLOW = /release|build|package|desktop/i;

function releaseBuild(
  card: ReleaseCard,
  os: ReleaseBuildOs,
  runs: ReadonlyArray<ActionsRun>,
  jobsOf: JobsOf,
  found: ActionsRelease | null,
): ReleaseBuildView | null {
  const reported = card.builds?.find((build) => build.os === os) ?? null;
  const view = (
    state: BuildState,
    source: ReleaseBuildView["source"],
    run: ActionsRun | null = null,
    jobs: ReadonlyArray<ActionsJob> = [],
  ): ReleaseBuildView => ({ os, state, source, run, jobs, reported });
  // A build made on a computer has no run: a run that also has such a job is another build.
  if (reported?.on !== "local") {
    for (const run of runs) {
      const jobs = buildJobs(jobsOf(run) ?? [], os);
      if (jobs.length > 0) return view(buildStateOf(jobs), "run", run, jobs);
    }
    const [newest] = runs;
    // It ended before it got to the build the agent said it would make.
    if (
      newest !== undefined &&
      reported !== null &&
      jobsOf(newest) !== null &&
      RELEASE_WORKFLOW.test(newest.workflow) &&
      (newest.status === "failed" || newest.status === "cancelled")
    ) {
      return view(newest.status, "run", newest);
    }
  }
  const onRelease = found?.files.some((file) => FILE_NAME[os].test(file)) ?? false;
  if (onRelease && reported?.state !== "failed") return view("built", "file");
  if (reported !== null) return view(reported.state, "reported");
  return card.builds === undefined ? null : view("waiting", "none");
}

export function releaseBuilds(
  card: ReleaseCard,
  runs: ReadonlyArray<ActionsRun>,
  jobsOf: JobsOf,
  found: ActionsRelease | null,
): ReadonlyArray<ReleaseBuildView> {
  return RELEASE_BUILD_OS.flatMap(
    (os) => releaseBuild(card, os, releaseBuildRuns(runs), jobsOf, found) ?? [],
  );
}

/** How long a build took, from GitHub or from the agent's own start and end. Never a live guess. */
export function buildDuration(build: ReleaseBuildView, now: number): number | null {
  if (build.source === "run") return buildTime(build.jobs, now);
  // A time the agent gave is no part of what GitHub confirms.
  if (build.source === "file") return null;
  const { startedAt, endedAt } = build.reported ?? {};
  if (startedAt === undefined || endedAt === undefined) return null;
  const time = Date.parse(endedAt) - Date.parse(startedAt);
  return time > 0 ? time : null;
}

export type ReleasePhase = ReleaseCard["state"] | "build-failed";

/** Where the release is. GitHub's word that it is out, or still a draft, wins over the agent's. */
export function releasePhase(
  card: ReleaseCard,
  found: ActionsRelease | null,
  builds: ReadonlyArray<ReleaseBuildView>,
): { readonly phase: ReleasePhase; readonly live: boolean } {
  if (found?.state === "published") return { phase: "published", live: true };
  if (card.state === "failed") return { phase: "failed", live: false };
  if (builds.some((build) => build.state === "failed" && build.source === "run")) {
    return { phase: "build-failed", live: true };
  }
  if (found?.state === "draft") return { phase: "draft", live: true };
  return { phase: card.state, live: false };
}

const RELEASE_STEPS = ["notes", "checks", "builds", "draft", "identity", "publish"] as const;

export interface ReleaseStepState {
  readonly id: (typeof RELEASE_STEPS)[number];
  readonly status: StepStatus;
  readonly note: string | null;
  /** Read from GitHub, not reported by the agent. */
  readonly live:
    | { readonly kind: "checks"; readonly checks: ReleaseChecks }
    | { readonly kind: "builds"; readonly built: number; readonly total: number }
    | { readonly kind: "draft" | "published" }
    | null;
  /** The release says published, but nobody reported this step. */
  readonly notReported: boolean;
}

/** An agent's word for a step never turns it green. */
const REPORTED_STATUS = { todo: "todo", now: "now", done: "said", failed: "bad" } as const;
const CHECKS_STATUS: Record<ReleaseChecks["kind"], StepStatus> = {
  none: "todo",
  unknown: "todo",
  passing: "done",
  running: "now",
  failing: "bad",
  cancelled: "warn",
};

export function buildsStatus(builds: ReadonlyArray<ReleaseBuildView>): StepStatus {
  const has = (state: BuildState) => builds.some((build) => build.state === state);
  if (has("failed")) return "bad";
  if (has("cancelled")) return "warn";
  if (has("building")) return "now";
  if (!builds.every((build) => build.state === "built")) return "todo";
  return builds.every((build) => build.source === "run" || build.source === "file")
    ? "done"
    : "said";
}

/**
 * The steps in their fixed order: those the card names, and those GitHub knows something about.
 * A live fact replaces the agent's word, so a reported "done" can't hide a failure.
 */
export function releaseSteps(
  card: Pick<ReleaseCard, "steps">,
  facts: {
    readonly phase: ReleasePhase;
    readonly checks: ReleaseChecks | null;
    readonly builds: ReadonlyArray<ReleaseBuildView>;
    readonly found: ActionsRelease | null;
  },
): ReadonlyArray<ReleaseStepState> {
  const live = (id: ReleaseStepId): Pick<ReleaseStepState, "live" | "status"> | null => {
    if (id === "checks" && facts.checks !== null) {
      return {
        status: CHECKS_STATUS[facts.checks.kind],
        live: { kind: "checks", checks: facts.checks },
      };
    }
    if (id === "draft" && facts.found !== null) {
      return { status: "done", live: { kind: "draft" } };
    }
    if (id === "publish" && facts.found?.state === "published") {
      return { status: "done", live: { kind: "published" } };
    }
    return null;
  };
  const step = (id: ReleaseStepId): ReadonlyArray<ReleaseStepState> => {
    const named = card.steps?.find((candidate) => candidate.id === id);
    const known = live(id);
    // Without a list of steps only the checks are worth a step of their own.
    if (named === undefined && (known === null || (card.steps === undefined && id !== "checks"))) {
      return [];
    }
    const state = named?.state ?? "todo";
    const notReported =
      facts.phase === "published" && known === null && (state === "todo" || state === "now");
    return [
      {
        id,
        status: known?.status ?? (notReported ? "todo" : REPORTED_STATUS[state]),
        note: named?.note ?? null,
        live: known?.live ?? null,
        notReported,
      },
    ];
  };
  const { builds } = facts;
  const buildsStep: ReadonlyArray<ReleaseStepState> =
    builds.length === 0
      ? []
      : [
          {
            id: "builds",
            status: buildsStatus(builds),
            note: null,
            live: {
              kind: "builds",
              built: builds.filter((build) => build.state === "built").length,
              total: builds.length,
            },
            notReported: false,
          },
        ];
  return RELEASE_STEPS.flatMap((id) => (id === "builds" ? buildsStep : step(id)));
}

/** The newest card of a release, with the commit and builds an earlier one gave. */
export function carriedRelease(cards: ReadonlyArray<ReleaseCard>): ReleaseCard | null {
  const newest = cards.at(-1);
  if (newest === undefined) return null;
  const commit = cards.findLast((card) => card.commit !== undefined)?.commit;
  const builds = cards.findLast(
    (card) => card.builds !== undefined && (card.commit === undefined || card.commit === commit),
  )?.builds;
  return {
    ...newest,
    ...(commit === undefined ? {} : { commit }),
    ...(builds === undefined ? {} : { builds }),
  };
}
