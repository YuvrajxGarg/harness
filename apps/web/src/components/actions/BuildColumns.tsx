import type { ActionsJob, ActionsStatus } from "@t3tools/contracts";
import type { ReleaseBuildOs } from "@t3tools/shared/leadCards";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, T, useGT, useMessages } from "gt-react";
import { AppWindowIcon, ExternalLinkIcon, LaptopIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { stepDuration, webLink } from "./actions.logic";
import { ActionsStatusIcon } from "./actionsPresentation";
import { buildSteps, type BuildState } from "./builds.logic";

const STATE = {
  waiting: { label: msg("Waiting", { $context: "an app build" }), badge: "secondary" },
  building: { label: msg("Building", { $context: "an app build" }), badge: "info" },
  built: { label: msg("Built", { $context: "an app build" }), badge: "success" },
  failed: { label: msg("Failed", { $context: "an app build" }), badge: "error" },
  cancelled: { label: msg("Cancelled", { $context: "an app build" }), badge: "secondary" },
} as const;

const ICON_STATUS: Record<BuildState, ActionsStatus> = {
  waiting: "waiting",
  building: "running",
  built: "passed",
  failed: "failed",
  cancelled: "cancelled",
};

const OS_ICON = { mac: LaptopIcon, windows: AppWindowIcon } as const;

export const useOsName = () => {
  const gt = useGT();
  return (os: ReleaseBuildOs) =>
    os === "mac"
      ? gt("Mac", { $context: "the computer an app is built for" })
      : gt("Windows", { $context: "the computer an app is built for" });
};

/** The state in words. */
export const buildStateLabel = (state: BuildState) => STATE[state].label;

/** An icon in a result color only for what GitHub itself says. */
export function BuildStateIcon({
  state,
  live,
  className,
}: {
  readonly state: BuildState;
  readonly live: boolean;
  readonly className?: string;
}) {
  return (
    <ActionsStatusIcon
      // Nothing here watches a build an agent reports, so nothing spins for it.
      status={!live && state === "building" ? "waiting" : ICON_STATUS[state]}
      hidden
      className={cn(!live && state !== "failed" && "text-muted-foreground", className)}
    />
  );
}

export interface BuildColumn {
  readonly os: ReleaseBuildOs;
  readonly state: BuildState;
  /** GitHub's own word, not an agent's. */
  readonly live: boolean;
  readonly where: string;
  readonly durationMs: number | null;
  readonly jobs: ReadonlyArray<ActionsJob>;
  readonly note?: ReactNode;
  readonly runUrl?: string | null;
}

function Steps({ job, now }: { readonly job: ActionsJob; readonly now: number }) {
  const gt = useGT();
  const resolve = useMessages();
  const steps = buildSteps(job);
  if (steps.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>GitHub lists no steps for this build yet.</T>
      </p>
    );
  }
  return (
    <ol
      className="m-0 flex list-none flex-col gap-2 p-0"
      aria-label={gt("Steps of {job}", { job: job.name })}
    >
      {steps.map((step) => {
        const time = step.status === "waiting" ? null : stepDuration(step, now);
        const idle = step.status === "waiting" || step.status === "skipped";
        return (
          <li
            key={step.number}
            data-build-step={step.status}
            className={cn(
              "flex min-w-0 items-start gap-2 text-sm",
              idle && "text-muted-foreground",
            )}
          >
            <ActionsStatusIcon status={step.status} className="mt-0.5" />
            <span className="min-w-0 flex-1 wrap-anywhere">{step.name}</span>
            <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
              {step.status === "skipped"
                ? gt("Not run", { $context: "a build step that was skipped" })
                : time === null
                  ? null
                  : time < 1_000
                    ? "<1s"
                    : formatDuration(time, resolve)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Column({ build, now }: { readonly build: BuildColumn; readonly now: number }) {
  const resolve = useMessages();
  const osName = useOsName();
  const titleId = useId();
  const Icon = OS_ICON[build.os];
  const { badge, label } = STATE[build.state];
  const failed = build.state === "failed";
  return (
    <section
      aria-labelledby={titleId}
      data-build-column={build.os}
      data-build-state={build.state}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card/60 p-4",
        failed && "border-destructive/50",
      )}
    >
      <header className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <Icon aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-24 flex-1">
          <h3 id={titleId} className="text-base font-semibold">
            {osName(build.os)}
          </h3>
          <p className="text-xs text-muted-foreground wrap-anywhere">{build.where}</p>
        </div>
        <Badge size="sm" variant={build.live || failed ? badge : "outline"}>
          {resolve(label)}
        </Badge>
        {build.durationMs === null ? null : (
          <span className="text-xs leading-5 text-muted-foreground tabular-nums">
            {formatDuration(build.durationMs, resolve)}
          </span>
        )}
      </header>
      {build.note === undefined ? null : (
        <div className="text-sm text-muted-foreground">{build.note}</div>
      )}
      {build.jobs.map((job) => {
        const link = job.status === "failed" ? webLink(job.url) : null;
        return (
          <div key={job.id} className="flex flex-col gap-3">
            {build.jobs.length > 1 ? (
              <h4 className="text-xs font-medium text-muted-foreground">{job.name}</h4>
            ) : null}
            <Steps job={job} now={now} />
            {link === null ? null : (
              <Button
                size="sm"
                variant="outline"
                className="self-start"
                render={<a href={link} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLinkIcon aria-hidden />
                <T>Open log on GitHub</T>
              </Button>
            )}
          </div>
        );
      })}
      {build.jobs.length === 0 && build.runUrl != null && webLink(build.runUrl) !== null ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          render={
            <a
              href={webLink(build.runUrl) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <ExternalLinkIcon aria-hidden />
          <T>Open on GitHub</T>
        </Button>
      ) : null}
    </section>
  );
}

/** The builds of one release side by side, or one under the other when there is no room. */
export function BuildColumns({
  builds,
  now,
}: {
  readonly builds: ReadonlyArray<BuildColumn>;
  readonly now: number;
}) {
  return (
    <div className="@container/builds">
      <div className="grid items-start gap-3 @lg/builds:grid-cols-2 @lg/builds:items-stretch">
        {builds.map((build) => (
          <Column key={build.os} build={build} now={now} />
        ))}
      </div>
    </div>
  );
}
