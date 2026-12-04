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

import { isUnfinished } from "../actions/actions.logic";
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

const linkTarget = (url: string | undefined) => (url === undefined ? null : gitHubLinkTarget(url));
const isReleasesLink = (kind: string | undefined) => kind === "release" || kind === "releases";

/** The repository whose releases page a card names. */
const releasesRepositoryOf = (card: ReleaseCard) => {
  const link = linkTarget(card.link);
  return link !== null && isReleasesLink(link.kind) ? link.repo : null;
};

/** The repository a card's code is in: its commit's, its pull request's, or its link's. */
const codeRepositoryOf = (card: ReleaseCard) => {
  const link = linkTarget(card.link);
  const repository =
    releaseCommit(card)?.repository ??
    linkTarget(card.pr)?.repo ??
    (link !== null && !isReleasesLink(link.kind) ? link.repo : undefined);
  return repository?.toLowerCase() ?? null;
};

/**
 * Which project each card of one version is about, so two projects that release the same version
 * in one chat never share a card. A card is joined to another only when they name the same
 * repository; a card that could be about more than one project stays on its own.
 */
export function releaseProjects(cards: ReadonlyArray<ReleaseCard>): ReadonlyArray<string> {
  const code = cards.map(codeRepositoryOf);
  const releases = cards.map((card) => releasesRepositoryOf(card)?.toLowerCase() ?? null);
  const projects = [...new Set(code.filter((repository) => repository !== null))];
  const releasedFrom = (repository: string) =>
    projects.filter(
      (project) =>
        project === repository ||
        code.some((each, index) => each === project && releases[index] === repository),
    );
  const keys = cards.map((_card, index) => {
    const own = code[index];
    if (own != null) return own;
    const named = releases[index];
    if (named == null) return null;
    const from = releasedFrom(named);
    if (from.length === 1) return from[0]!;
    return projects.length === 0 ? `releases ${named}` : `alone ${index}`;
  });
  const known = new Set(keys.filter((key) => key !== null));
  const [only] = known;
  // A card that names no repository belongs to the one project, or to none when there are more.
  return keys.map((key, index) => key ?? (known.size <= 1 ? (only ?? "") : `alone ${index}`));
}

/** The repository whose releases page the cards name, or null when they name none or several. */
const releasesRepository = (cards: ReadonlyArray<ReleaseCard>) => {
  const named = new Map(
    cards.flatMap((card) => {
      const repository = releasesRepositoryOf(card);
      return repository === null ? [] : [[repository.toLowerCase(), repository] as const];
    }),
  );
  const newest = cards.at(-1);
  const own = newest === undefined ? null : releasesRepositoryOf(newest);
  if (own !== null || named.size > 1) return own;
  return [...named.values()][0];
};

/** The cards about the same project as the newest one. */
const ownProject = (cards: ReadonlyArray<ReleaseCard>) => {
  const keys = releaseProjects(cards);
  const newest = keys.at(-1);
  return cards.filter((_card, index) => keys[index] === newest);
};

/** What to ask GitHub for a release, from its cards, oldest first; null when none names it. */
export function releaseQuestion(cards: ReadonlyArray<ReleaseCard>) {
  const card = carriedRelease(cards);
  if (card === null) return null;
  const commit = releaseCommit(card);
  const named = releasesRepository(ownProject(cards));
  // Releases are in the code's own repository, unless the cards name another one, or several.
  const repository =
    named === undefined ? (commit?.repository ?? linkTarget(card.pr)?.repo) : named;
  if (commit === null && repository == null) return null;
  return {
    host: "github.com",
    ...(commit === null ? {} : { commit }),
    ...(repository == null ? {} : { release: { repository, version: plainVersion(card.version) } }),
  };
}

/** The newest run of each workflow that main's push started on the commit. Every one counts. */
export function mainCheckRuns<Run extends ActionsRun>(runs: ReadonlyArray<Run>) {
  const seen = new Set<number>();
  return runs.filter((run) => {
    const own = run.event === "push" && run.branch !== null && MAIN_BRANCHES.has(run.branch);
    if (!own || seen.has(run.workflowId)) return false;
    seen.add(run.workflowId);
    return true;
  });
}

/** The check runs whose jobs are read: only a few, to keep GitHub's budget. */
export const checkRunsToRead = <Run extends ActionsRun>(runs: ReadonlyArray<Run>) =>
  runs.slice(0, MAX_CHECK_RUNS);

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
const otherOs = (os: ReleaseBuildOs) => RELEASE_BUILD_OS.filter((other) => other !== os);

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
  const onRelease = found?.files.some((file) => FILE_NAME[os].test(file)) ?? false;
  // A build made on a computer has no run: a run that also has such a job is another build.
  if (reported?.on !== "local") {
    for (const [index, run] of runs.entries()) {
      const read = jobsOf(run);
      const jobs = buildJobs(read ?? [], os);
      if (jobs.length > 0) return view(buildStateOf(jobs), "run", run, jobs);
      // A run that builds only the other app says nothing of this one.
      if (read !== null && otherOs(os).some((other) => buildJobs(read, other).length > 0)) continue;
      const older = runs.slice(index + 1).some((each) => buildJobs(jobsOf(each) ?? [], os).length);
      const buildsApps = RELEASE_WORKFLOW.test(run.workflow);
      const ended = run.status === "failed" || run.status === "cancelled";
      // It ended before it got to the build.
      if (read !== null && ended && buildsApps && (reported !== null || older || onRelease)) {
        return view(run.status as BuildState, "run", run);
      }
      // A newer run may still make it, so an older build or file is not this release's yet.
      const pending =
        (read === null && run.status !== "passed") ||
        (isUnfinished(run.status) && (read === null || read.length === 0 || buildsApps));
      if (pending && (older || onRelease)) return { ...view("waiting", "none"), reported: null };
      if (pending) break;
    }
  }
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
export function carriedRelease(all: ReadonlyArray<ReleaseCard>): ReleaseCard | null {
  const cards = ownProject(all);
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
