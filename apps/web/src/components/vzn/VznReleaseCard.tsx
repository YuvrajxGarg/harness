import type { ReleaseCard } from "@t3tools/shared/leadCards";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react";
import { ColumnsIcon, RocketIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "../../lib/utils";
import { formatShortTimestamp } from "../../timestampFormat";
import {
  BuildColumns,
  BuildStateIcon,
  buildStateLabel,
  useOsName,
  type BuildColumn,
} from "../actions/BuildColumns";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { GitHubLinkRow } from "./GitHubLinkRow";
import {
  buildDuration,
  carriedRelease,
  type ReleaseBuildView,
  type ReleasePhase,
  type ReleaseStepState,
} from "./releaseFacts";
import { useCardSeen, useReleaseFacts, type ReleaseFacts } from "./useReleaseFacts";
import { CardSteps, checksCounts, useChecksText } from "./VznCardSteps";

export interface ReleaseHistory {
  /** Every card of the release, oldest first. */
  readonly history: ReadonlyArray<ReleaseCard>;
  /** When the newest was written. */
  readonly at: string;
}

const CARD = "animate-step-in rounded-xl border border-border/70 bg-card/60 px-3.5 py-3";
const COLLAPSED_CHANGES = 2;

const isLiveBuild = ({ source }: ReleaseBuildView) => source === "run" || source === "file";

/** A release: GitHub's own facts where it has them, and the agent's word for the rest. */
export function VznReleaseCard(props: {
  readonly card: ReleaseCard;
  readonly history: ReleaseHistory | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const osName = useOsName();
  const [expanded, setExpanded] = useState(false);
  const [buildsOpen, setBuildsOpen] = useState(false);
  const history = props.history?.history ?? [props.card];
  const card = carriedRelease(history) ?? props.card;
  const [seen, watch] = useCardSeen();
  const facts = useReleaseFacts({
    card,
    history,
    at: props.history?.at ?? null,
    seen,
    shownElsewhere: buildsOpen,
  });
  const { version, summary, changes = [], link } = card;
  const collapsible = changes.length > COLLAPSED_CHANGES + 1;
  const shown = collapsible && !expanded ? changes.slice(0, COLLAPSED_CHANGES) : changes;
  const phaseLabel: Record<ReleasePhase, string> = {
    progress: gt("In progress", { $context: "release state" }),
    draft: gt("Draft", { $context: "release state" }),
    published: gt("Published", { $context: "release state" }),
    failed: gt("Failed", { $context: "release state" }),
    "build-failed": gt("Build failed", { $context: "release state" }),
  };
  const badge =
    facts.phase === "failed" || facts.phase === "build-failed"
      ? "error"
      : facts.phase === "published" && facts.live
        ? "success"
        : "secondary";
  // GitHub is ahead of what the agent last wrote, so its sentence is only its sentence.
  const ahead = facts.live && facts.phase !== card.state;
  const anyLive =
    facts.live ||
    facts.builds.some(isLiveBuild) ||
    facts.steps.some((step) => step.live !== null && step.live.kind !== "builds");
  return (
    <article
      ref={watch}
      className={cn(CARD, "@container", badge === "error" && "border-destructive/50")}
      data-lead-card="release"
      data-release-phase={facts.phase}
    >
      {anyLive ? null : (
        <p className="mb-2 text-muted-foreground text-xs">{gt("Reported by the agent")}</p>
      )}
      <div className="flex min-w-0 items-center gap-2">
        <RocketIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate font-medium text-sm">
          {gt("Release {name}", { name: version })}
        </span>
        <Badge variant={badge} size="sm" role="status">
          {phaseLabel[facts.phase]}
        </Badge>
      </div>
      <p className={cn("mt-1.5 text-sm", ahead && "text-muted-foreground")}>
        {ahead ? gt('Agent said: "{text}"', { text: summary }) : summary}
      </p>
      <ReleaseSteps facts={facts} />
      {facts.builds.length === 0 ? null : (
        <ul
          className="mt-2 grid list-none gap-1.5 @[25rem]:auto-cols-fr @[25rem]:grid-flow-col"
          aria-label={gt("Builds", { $context: "a step of a release" })}
        >
          {facts.builds.map((build) => {
            const time = buildDuration(build, facts.now);
            return (
              <li
                key={build.os}
                data-release-build={build.os}
                data-build-state={build.state}
                data-build-source={build.source}
                className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs"
              >
                <BuildStateIcon state={build.state} live={isLiveBuild(build)} />
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-medium">{osName(build.os)}</span>{" "}
                  <span className="text-muted-foreground">
                    {resolve(buildStateLabel(build.state))}
                    {build.source === "reported" ? ` · ${gt("reported")}` : null}
                  </span>
                </span>
                {time === null ? null : (
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatDuration(time, resolve)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ReleaseSources facts={facts} />
      {facts.builds.length === 0 ? null : (
        <Button
          size="xs"
          variant="outline"
          className="mt-2"
          aria-haspopup="dialog"
          onClick={() => setBuildsOpen(true)}
        >
          <ColumnsIcon aria-hidden />
          {gt("Open builds")}
        </Button>
      )}
      {shown.length === 0 ? null : (
        <ul className="mt-1.5 grid list-disc gap-0.5 ps-4 text-muted-foreground text-xs">
          {[...new Set(shown)].map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      )}
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-1.5 text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
        >
          {expanded
            ? gt("Show fewer changes")
            : gt("Show all {count} changes", { count: changes.length })}
        </button>
      ) : null}
      {card.pr === undefined ? null : <GitHubLinkRow url={card.pr} />}
      {link === undefined ? null : <GitHubLinkRow url={link} />}
      <Dialog open={buildsOpen} onOpenChange={setBuildsOpen}>
        <BuildsDialog card={card} facts={facts} />
      </Dialog>
    </article>
  );
}

function ReleaseSteps({ facts }: { readonly facts: ReleaseFacts }) {
  const gt = useGT();
  const checksText = useChecksText();
  const { steps, phase, stale } = facts;
  if (steps.length === 0) return null;
  const names = {
    notes: gt("Notes", { $context: "a step of a release" }),
    checks: gt("Checks", { $context: "a step of a release" }),
    builds: gt("Builds", { $context: "a step of a release" }),
    draft: gt("Draft", { $context: "a step of a release" }),
    identity: gt("Identity", { $context: "a step of a release" }),
    publish: gt("Publish", { $context: "a step of a release" }),
  };
  const stateText = (step: ReleaseStepState) => {
    switch (step.status) {
      case "said":
        return gt("Reported done");
      case "bad":
        return gt("Failed", { $context: "a step of a release" });
      case "now":
        return gt("Now", { $context: "a step of a release" });
      default:
        return phase === "failed" || phase === "build-failed"
          ? gt("Stopped", { $context: "a step of a release" })
          : gt("Not yet", { $context: "a step that has not started" });
    }
  };
  const liveText = (live: NonNullable<ReleaseStepState["live"]>) => {
    switch (live.kind) {
      case "checks":
        if (live.checks.kind === "none") return gt("None on main yet");
        if (live.checks.kind === "cancelled") return gt("Cancelled", { $context: "checks" });
        if (live.checks.kind === "running" && live.checks.counts !== null) {
          const { passed, total } = live.checks.counts;
          return gt("{passed} of {total} jobs done", { passed, total });
        }
        return checksText(live.checks);
      case "builds": {
        const failed = facts.builds.filter((build) => build.state === "failed").length;
        return failed > 0
          ? gt("{count} failed", { count: failed })
          : gt("{built} of {total} built", { built: live.built, total: live.total });
      }
      case "draft":
        return gt("On GitHub");
      case "published":
        return gt("Published", { $context: "release state" });
    }
  };
  const detail = (step: ReleaseStepState) => {
    if (step.live !== null) {
      const text = liveText(step.live);
      return stale && step.live.kind === "checks" ? gt("{text}, at last read", { text }) : text;
    }
    if (step.notReported) return gt("Not reported");
    return step.note ?? stateText(step);
  };
  const current =
    phase === "published"
      ? undefined
      : (steps.find((step) => step.status === "bad") ??
        steps.find((step) => step.status === "now") ??
        steps.find((step) => step.status === "todo"));
  return (
    <div data-release-steps="">
      <CardSteps
        steps={steps.map((step) => {
          const old = stale && step.live?.kind === "checks";
          const checks =
            step.live?.kind === "checks" &&
            step.live.checks.kind !== "none" &&
            step.live.checks.kind !== "cancelled"
              ? step.live.checks
              : null;
          return {
            id: step.id,
            label: names[step.id],
            status: old ? "todo" : step.status,
            // A build an agent reports is not watched, so nothing spins for it.
            running: step.live?.kind !== "builds" || facts.builds.some(isLiveBuild),
            detail: detail(step),
            spoken:
              step.live === null && !step.notReported && step.note !== null
                ? stateText(step)
                : undefined,
            counts: checks === null || old ? null : checksCounts(checks),
            current: step === current,
          };
        })}
      />
    </div>
  );
}

/** Which of the facts above are GitHub's, and which are the agent's word. */
function ReleaseSources({ facts }: { readonly facts: ReleaseFacts }) {
  const gt = useGT();
  const osName = useOsName();
  const { steps, builds, question, stale, found } = facts;
  if (steps.length === 0 && builds.length === 0 && found === null) return null;
  const checks = steps.some((step) => step.live?.kind === "checks");
  const sha = question?.commit?.sha.slice(0, 8);
  const fromGitHub = builds.filter(isLiveBuild);
  const reportedSteps = steps.some((step) => step.live === null && !step.notReported);
  const reportedBuilds = builds.filter((build) => build.source === "reported");
  const releases = question?.release?.repository;
  const runs = fromGitHub.flatMap((build) => (build.run === null ? [] : [build.run.id]));
  const parts = [
    checks && sha !== undefined
      ? gt("checks of main at {commit} in {repository}", {
          commit: sha,
          repository: question?.commit?.repository ?? "",
        })
      : null,
    ...fromGitHub.map((build) =>
      gt("{os} build", { os: osName(build.os), $context: "an app build, Mac or Windows" }),
    ),
    found !== null && releases !== undefined
      ? gt("release {tag} in {repository}", { tag: found.tag, repository: releases })
      : null,
  ].filter((part) => part !== null);
  return (
    <p className="mt-2 text-muted-foreground text-xs" data-release-sources="">
      {parts.length === 0
        ? null
        : stale
          ? gt("From GitHub at last read: {parts}.", { parts: parts.join(", ") })
          : gt("Live from GitHub: {parts}.", { parts: parts.join(", ") })}{" "}
      {runs.length === 0
        ? null
        : `${gt("Run {name}", {
            name: [...new Set(runs)].join(", "),
            $context: "a GitHub Actions workflow run",
          })}. `}
      {parts.length === 0
        ? gt("Steps reported by the agent")
        : reportedSteps && reportedBuilds.length > 0
          ? gt("Other steps and the {os} build are reported by the agent.", {
              os: reportedBuilds.map((build) => osName(build.os)).join(", "),
            })
          : reportedSteps
            ? gt("Other steps are reported by the agent.")
            : reportedBuilds.length > 0
              ? gt("The {os} build is reported by the agent.", {
                  os: reportedBuilds.map((build) => osName(build.os)).join(", "),
                })
              : null}
    </p>
  );
}

function BuildsDialog({
  card,
  facts,
}: {
  readonly card: ReleaseCard;
  readonly facts: ReleaseFacts;
}) {
  const gt = useGT();
  const { timestampFormat } = use(TimelineRowCtx);
  const commit = facts.question?.commit;
  const clock = (at: string) => formatShortTimestamp(at, timestampFormat);
  const column = (build: ReleaseBuildView): BuildColumn => {
    const { reported, run } = build;
    const local = reported?.on === "local";
    const times =
      build.source === "run" || reported === null
        ? []
        : [
            reported.startedAt === undefined
              ? null
              : gt("Started at {time}.", { time: clock(reported.startedAt) }),
            reported.endedAt === undefined
              ? null
              : gt("Ended at {time}.", { time: clock(reported.endedAt) }),
          ].filter((line) => line !== null);
    const notes =
      build.source === "run"
        ? build.jobs.length === 0
          ? [gt("The run ended before this build started.")]
          : []
        : [
            ...times,
            build.source === "file"
              ? gt("Its file is on the release on GitHub.")
              : local
                ? gt(
                    "Built on a computer, so GitHub has no steps for it. Only the start and end the agent reports show here.",
                  )
                : build.source === "reported"
                  ? gt("Reported by the agent. No GitHub run builds it from this commit yet.")
                  : gt("No build is known yet."),
          ];
    return {
      os: build.os,
      state: build.state,
      live: isLiveBuild(build),
      where:
        run !== null
          ? gt("GitHub, {workflow}, run {id}", { workflow: run.workflow, id: run.id })
          : build.source === "file" && !local
            ? gt("On the release on GitHub")
            : local
              ? gt("Built on a computer, reported by the agent")
              : build.source === "reported"
                ? gt("Reported by the agent")
                : "GitHub",
      durationMs: buildDuration(build, facts.now),
      jobs: build.jobs,
      runUrl: run?.url ?? null,
      ...(notes.length === 0 ? {} : { note: notes.join(" ") }),
    };
  };
  return (
    <DialogPopup className="max-w-4xl">
      <DialogHeader>
        <DialogTitle>{gt("Builds for {version}", { version: card.version })}</DialogTitle>
        <DialogDescription>
          {commit === undefined
            ? gt("The agent gave no commit, so VZN can't find these builds on GitHub.")
            : facts.stale
              ? gt("{repository}, commit {commit}. Last read from GitHub; it may be out of date.", {
                  repository: commit.repository,
                  commit: commit.sha.slice(0, 8),
                })
              : gt("{repository}, commit {commit}. GitHub's steps are live.", {
                  repository: commit.repository,
                  commit: commit.sha.slice(0, 8),
                })}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <BuildColumns builds={facts.builds.map(column)} now={facts.now} />
      </DialogPanel>
    </DialogPopup>
  );
}
