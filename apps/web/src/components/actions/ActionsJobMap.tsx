import type { ActionsJob, ActionsStatus } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  clockLabel,
  isUnfinished,
  jobMap,
  stepDuration,
  webLink,
  type JobBar,
  type PageRun,
} from "./actions.logic";
import { ActionsStatusIcon, statusBarClass, statusLabel } from "./actionsPresentation";

const TICKS = [0, 0.25, 0.5, 0.75, 1] as const;
const LEGEND = [
  { status: "passed", label: msg("Passed", { $context: "workflow run status" }) },
  { status: "running", label: msg("Running", { $context: "workflow run status" }) },
  { status: "failed", label: msg("Failed", { $context: "workflow run status" }) },
] as const satisfies ReadonlyArray<{ status: ActionsStatus; label: unknown }>;

function JobSteps({ job, now }: { readonly job: ActionsJob; readonly now: number }) {
  const resolve = useMessages();
  const gt = useGT();
  const link = webLink(job.url);
  return (
    <div className="mb-2 ml-6 flex flex-col gap-2 border-l border-border py-1 pl-3">
      {job.steps.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>GitHub lists no steps for this job yet.</T>
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label={gt("Steps")}>
          {job.steps.map((step) => {
            const duration = stepDuration(step, now);
            return (
              <li key={step.number} className="flex min-w-0 items-center gap-2 text-xs">
                <ActionsStatusIcon status={step.status} className="size-3.5" />
                <span className="min-w-0 flex-1 truncate">{step.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {step.status === "skipped"
                    ? resolve(statusLabel("skipped"))
                    : duration === null
                      ? null
                      : duration < 1_000
                        ? "<1s"
                        : formatDuration(duration, resolve)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {link === null ? null : (
          <Button
            size="xs"
            variant="outline"
            render={<a href={link} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Open log on GitHub</T>
          </Button>
        )}
        {isUnfinished(job.status) ? (
          <span className="text-xs text-muted-foreground">
            <T>GitHub shares the log here after the job ends.</T>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function JobRow({
  bar: { job, bar, durationMs },
  now,
}: {
  readonly bar: JobBar;
  readonly now: number;
}) {
  const resolve = useMessages();
  const [open, setOpen] = useState(false);
  const stepsId = useId();
  const failed = job.status === "failed";
  const time = durationMs === null ? null : formatDuration(durationMs, resolve);
  const end = bar === null ? 0 : bar.left + bar.width + bar.estimate;
  const note = time ?? resolve(statusLabel(job.status));
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? stepsId : undefined}
        onClick={() => setOpen(!open)}
        className="grid w-full grid-cols-1 items-center gap-x-3 rounded-md py-1 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @md/actions-detail:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] @2xl/actions-detail:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <ActionsStatusIcon status={job.status} />
          <span className={cn("min-w-0 wrap-anywhere", !open && "line-clamp-2")}>{job.name}</span>
          <span className="sr-only">{note}</span>
        </span>
        <span aria-hidden className="relative block h-5">
          {TICKS.map((tick) => (
            <span
              key={tick}
              className="absolute inset-y-0.5 w-px bg-border"
              style={{ left: `${tick * 100}%` }}
            />
          ))}
          {bar === null ? null : (
            <>
              <span
                className={cn(
                  "absolute top-1/2 flex -translate-y-1/2 overflow-hidden rounded-sm",
                  failed ? "h-4 ring-1 ring-destructive" : "h-3",
                )}
                style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
              >
                <span
                  className={cn("h-full opacity-40", statusBarClass(job.status))}
                  style={{ width: `${bar.setup}%` }}
                />
                <span className={cn("h-full flex-1", statusBarClass(job.status))} />
              </span>
              {bar.estimate > 0 ? (
                <span
                  className="absolute top-1/2 h-3 -translate-y-1/2 rounded-sm border border-dashed border-muted-foreground/60"
                  style={{ left: `${bar.left + bar.width}%`, width: `${bar.estimate}%` }}
                />
              ) : null}
            </>
          )}
          <span
            className={cn(
              "absolute top-1/2 -translate-y-1/2 px-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums",
              end > 82 && "bg-background/80 rounded-sm text-foreground",
            )}
            style={
              end > 82 && bar !== null
                ? bar.left > 18
                  ? { right: `${100 - bar.left}%` }
                  : { right: 4 }
                : { left: `${end}%` }
            }
          >
            {note}
          </span>
        </span>
      </button>
      {open ? (
        <div id={stepsId}>
          <JobSteps job={job} now={now} />
        </div>
      ) : null}
    </li>
  );
}

/** Every job on one time line, so what ran side by side is seen side by side. */
export function ActionsJobMap({
  run,
  jobs,
  estimates,
  now,
}: {
  readonly run: PageRun;
  readonly jobs: ReadonlyArray<ActionsJob>;
  readonly estimates: ReadonlyArray<ActionsJob> | null;
  readonly now: number;
}) {
  const resolve = useMessages();
  const map = jobMap({ run, jobs, estimates: estimates ?? undefined, now });
  return (
    <div className="flex flex-col gap-1">
      <div
        aria-hidden
        className="grid grid-cols-1 gap-x-3 @md/actions-detail:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] @2xl/actions-detail:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
      >
        <div className="col-start-1 flex justify-between text-xs text-muted-foreground tabular-nums @md/actions-detail:col-start-2">
          {TICKS.map((tick) => (
            <span key={tick}>{clockLabel(map.totalMs * tick)}</span>
          ))}
        </div>
      </div>
      {map.groups.map((group, index) => (
        <section key={`${group.failed}:${group.name ?? ""}`} className="pt-1">
          {group.name === null && !group.failed && index === 0 ? null : (
            <h3
              className={cn(
                "text-xs font-medium",
                group.failed ? "text-destructive-foreground" : "text-muted-foreground",
              )}
            >
              {group.failed ? <T>Failed first</T> : (group.name ?? <T>Other jobs</T>)}
            </h3>
          )}
          <ul className="m-0 list-none p-0">
            {group.bars.map((bar) => (
              <JobRow key={bar.job.id} bar={bar} now={now} />
            ))}
          </ul>
        </section>
      ))}
      <p aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-3 rounded-sm bg-muted-foreground/40" />
          <T>Setting up (paler)</T>
        </span>
        {LEGEND.map(({ status, label }) => (
          <span key={status} className="flex items-center gap-1.5">
            <span className={cn("h-2.5 w-3 rounded-sm", statusBarClass(status))} />
            {resolve(label)}
          </span>
        ))}
        {estimates === null ? null : (
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-3 rounded-sm border border-dashed border-muted-foreground" />
            <T>Estimate from the last passed run</T>
          </span>
        )}
      </p>
    </div>
  );
}
