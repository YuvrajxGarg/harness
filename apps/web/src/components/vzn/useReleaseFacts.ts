import type { ActionsJob, ActionsRun } from "@t3tools/contracts";
import type { ReleaseCard } from "@t3tools/shared/leadCards";
import { use, useState } from "react";

import { observeIntersection } from "../../lib/observeIntersection";
import {
  refreshActionsJobs,
  refreshActionsRelease,
  useActionsJobsOf,
  useActionsRelease,
  type ActionsRunTarget,
} from "../../state/actions";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { isLive, isUnfinished, pollDelay } from "../actions/actions.logic";
import { anyUnfinishedJob } from "../actions/builds.logic";
import {
  useActionsClock,
  useActionsPoll,
  useActionsReturn,
  usePageVisible,
} from "../actions/useActionsClock";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import {
  checkRunsToRead,
  mainCheckRuns,
  releaseBuildRuns,
  releaseBuilds,
  releaseChecks,
  releasePhase,
  releaseQuestion,
  releaseSteps,
} from "./releaseFacts";

/** A release nobody published within a day is not waited for. */
const WAITED_FOR_MS = 24 * 60 * 60_000;
const IDLE_POLL_MS = 60_000;
const RETURN_READ_AFTER_MS = 10_000;

interface CardSeen {
  readonly now: boolean;
  readonly ever: boolean;
}

/** Whether an element is on screen, and whether it ever was. */
export function useCardSeen() {
  const [seen, setSeen] = useState<CardSeen>({ now: false, ever: false });
  const watch = (element: HTMLElement | null) =>
    element === null
      ? undefined
      : observeIntersection(element, ({ isIntersecting }) =>
          setSeen((current) =>
            current.now === isIntersecting
              ? current
              : { now: isIntersecting, ever: current.ever || isIntersecting },
          ),
        );
  return [seen, watch] as const;
}

/**
 * Reads a release card's facts from GitHub. It asks again only while the card and the page are on
 * screen and something is under way: a run, or a release that is not out yet.
 */
export function useReleaseFacts(input: {
  readonly card: ReleaseCard;
  readonly history: ReadonlyArray<ReleaseCard>;
  /** When the newest card was written, or null when nothing says. */
  readonly at: string | null;
  readonly seen: CardSeen;
  /** Something else shows the facts too, so the card may be off screen. */
  readonly shownElsewhere: boolean;
}) {
  const { card } = input;
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId ?? null;
  const { presentation } = useEnvironmentPresentation(environmentId);
  const capable =
    useServerConfigs().get(environmentId ?? ("" as never))?.environment.capabilities
      .actionsRelease === true;
  const { seen } = input;
  const question = releaseQuestion(input.history);
  const target =
    environmentId === null || !capable || question === null || !seen.ever
      ? null
      : { environmentId, input: question };
  const answer = useActionsRelease(target);
  const connected = presentation?.connection.phase === "connected";
  const pageVisible = usePageVisible();
  const visible = connected && pageVisible && (seen.now || input.shownElsewhere);

  const runs = answer.data?.commit?.runs ?? [];
  const found = answer.data?.release?.found ?? null;
  const checkRuns = mainCheckRuns(runs);
  const buildRuns = releaseBuildRuns(runs);
  const shown = [...checkRuns, ...buildRuns];
  const toRead = [...checkRunsToRead(checkRuns), ...buildRuns];
  const targets = toRead.flatMap((run): ReadonlyArray<ActionsRunTarget> =>
    environmentId === null
      ? []
      : [
          {
            environmentId,
            input: {
              projectId: run.projectId,
              host: run.host,
              repository: run.repository,
              runId: run.id,
              attempt: run.attempt,
            },
          },
        ],
  );
  const read = useActionsJobsOf(targets);
  const jobsByRun = new Map<number, ReadonlyArray<ActionsJob> | null>(
    toRead.map((run, index) => [run.id, read[index]?.jobs ?? null]),
  );
  const jobsOf = (run: ActionsRun) => jobsByRun.get(run.id) ?? null;

  const anyUnfinished = shown.some((run) => isUnfinished(run.status));
  const now = useActionsClock(!visible ? null : anyUnfinished ? 1_000 : 30_000);
  const live = shown.filter((run) => isLive(run, now));
  // The last read of a finished run's jobs may still show one running.
  const moving = toRead.flatMap((run, index) =>
    targets[index] !== undefined &&
    (live.includes(run) || (!isUnfinished(run.status) && anyUnfinishedJob(jobsOf(run))))
      ? [targets[index]]
      : [],
  );
  const problems = [answer.data?.commit?.error, answer.data?.release?.error];
  const limited = problems.filter((error) => error?.reason === "rate-limited");
  const pace = {
    visible,
    now,
    quota: answer.data?.quota ?? null,
    retryAt: limited.length === 0 ? null : Math.max(...limited.map((error) => error?.retryAt ?? 0)),
  };
  const refused = problems.some(
    (error) => error?.reason === "no-access" || error?.reason === "signed-out",
  );
  // Only GitHub's own word ends the wait: the agent's "published" may come before it shows.
  const waitedFor =
    found?.state !== "published" &&
    card.state !== "failed" &&
    !refused &&
    input.at !== null &&
    now - Date.parse(input.at) < WAITED_FOR_MS;
  const soon =
    live.length > 0 || (waitedFor && (found?.state === "draft" || card.state === "draft"));
  const base = pollDelay("list", { ...pace, live: soon || waitedFor });
  useActionsPoll(
    target === null || base === null ? null : soon ? base : Math.max(base, IDLE_POLL_MS),
    () => {
      if (target !== null) refreshActionsRelease(target);
    },
  );
  useActionsPoll(pollDelay("jobs", { ...pace, live: moving.length > 0 }), () => {
    for (const each of moving) refreshActionsJobs(each);
  });
  useActionsReturn(() => {
    const due = !answer.isPending && Date.now() - answer.dataUpdatedAt >= RETURN_READ_AFTER_MS;
    if (target !== null && due && (waitedFor || live.length > 0)) refreshActionsRelease(target);
  });

  // An answer GitHub never gave says nothing; not even that there are no checks.
  const commitRead = answer.data?.commit != null && answer.data.commit.readAt !== null;
  const checks = commitRead ? releaseChecks(checkRuns, jobsOf) : null;
  const builds = releaseBuilds(card, runs, jobsOf, found);
  const state = releasePhase(card, found, builds);
  return {
    now,
    /** GitHub's facts are the last ones read, not today's. */
    stale: !connected || problems.some((error) => error != null),
    question,
    checks,
    checkRuns,
    builds,
    found,
    ...state,
    steps: releaseSteps(card, { phase: state.phase, checks, builds, found }),
  };
}

export type ReleaseFacts = ReturnType<typeof useReleaseFacts>;
