import type { ActionsJob } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, T, useGT, useMessages } from "gt-react";
import type { KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { taskTitle } from "../vzn/agents";
import { countJobs, groupRuns, isLive, runDuration, type PageRun } from "./actions.logic";
import { ActionsStatusIcon, statusBarClass } from "./actionsPresentation";
import { ActionsThreadFace } from "./ActionsThreadLink";

const GROUP_LABELS = {
  running: msg("Running", { $context: "workflow run status" }),
  failed: msg("Failed", { $context: "workflow run status" }),
  finished: msg("Finished", { $context: "workflow run status" }),
} as const;

const MAX_SEGMENTS = 40;

function JobSegments({ jobs }: { readonly jobs: ReadonlyArray<ActionsJob> }) {
  const gt = useGT();
  const done = jobs.length - countJobs(jobs).running - countJobs(jobs).waiting;
  return (
    <span
      role="img"
      aria-label={gt("{done} of {total} jobs done", { done, total: jobs.length })}
      className="mt-1.5 flex gap-0.5"
    >
      {jobs.slice(0, MAX_SEGMENTS).map((job) => (
        <span
          key={job.id}
          className={cn("h-1 min-w-0.5 flex-1 rounded-full", statusBarClass(job.status))}
        />
      ))}
    </span>
  );
}

function RunRow({
  run,
  selected,
  jobs,
  now,
  showRepository,
  onSelect,
}: {
  readonly run: PageRun;
  readonly selected: boolean;
  readonly jobs: ReadonlyArray<ActionsJob> | null;
  readonly now: number;
  readonly showRepository: boolean;
  readonly onSelect: (key: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const thread = run.threads[0];
  const facts = [
    ...(showRepository ? [run.repository.split("/").at(-1)] : []),
    run.workflow,
    run.branch,
    ...(run.completedAt !== null || isLive(run, now)
      ? [formatDuration(runDuration(run, now), resolve)]
      : []),
  ].filter(Boolean);
  return (
    <button
      type="button"
      data-run-row={run.key}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(run.key)}
      className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent"
    >
      <ActionsStatusIcon status={run.status} className="mt-0.5" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{run.title}</span>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {facts.join(" · ")}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {thread === undefined ? (
            <span className="truncate">
              <T>No VZN thread</T>
            </span>
          ) : (
            <>
              <ActionsThreadFace thread={thread} size={14} />
              <span className="truncate">{taskTitle(thread)}</span>
              {run.threads.length > 1 ? (
                <span className="shrink-0">
                  {gt("+{count} more", { count: run.threads.length - 1 })}
                </span>
              ) : null}
            </>
          )}
          <span aria-hidden>·</span>
          <span className="shrink-0">{formatRelativeTimeLabel(run.createdAt, now, resolve)}</span>
        </span>
        {jobs !== null && jobs.length > 0 ? <JobSegments jobs={jobs} /> : null}
      </span>
    </button>
  );
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step =
    event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowUp"
        ? -1
        : event.key === "Home" || event.key === "End"
          ? 0
          : null;
  if (step === null || !(event.target instanceof HTMLElement)) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-run-row]")];
  const index = rows.indexOf(event.target);
  if (index === -1) return;
  event.preventDefault();
  const next = step === 0 ? (event.key === "Home" ? 0 : rows.length - 1) : index + step;
  rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
}

export function ActionsRunList({
  runs,
  selectedKey,
  jobsByRun,
  now,
  onSelect,
}: {
  readonly runs: ReadonlyArray<PageRun>;
  readonly selectedKey: string | null;
  readonly jobsByRun: ReadonlyMap<string, ReadonlyArray<ActionsJob>>;
  readonly now: number;
  readonly onSelect: (key: string) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const showRepository = new Set(runs.map((run) => run.repository)).size > 1;
  return (
    <nav
      aria-label={gt("Workflow runs")}
      className="flex flex-col gap-4 px-2 py-3"
      onKeyDown={moveFocus}
    >
      {groupRuns(runs).map(({ kind, runs: members }) => (
        <section key={kind} aria-label={resolve(GROUP_LABELS[kind])}>
          <h2 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
            {resolve(GROUP_LABELS[kind])} <span className="tabular-nums">{members.length}</span>
          </h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {members.map((run) => (
              <li key={run.key}>
                <RunRow
                  run={run}
                  selected={run.key === selectedKey}
                  jobs={jobsByRun.get(run.key) ?? null}
                  now={now}
                  showRepository={showRepository}
                  onSelect={onSelect}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
