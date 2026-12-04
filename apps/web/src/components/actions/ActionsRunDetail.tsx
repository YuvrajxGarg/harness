import type { ActionsJob } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { T, useGT, useMessages, Var } from "gt-react";
import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import { useId, useState, type Ref } from "react";

import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useActionsJobLog } from "~/state/actions";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  countJobs,
  failedJobs,
  failedStep,
  isUnfinished,
  jobDuration,
  runTarget,
  timeLeft,
  webLink,
  type PageRun,
} from "./actions.logic";
import { RELEASE_BUILD_OS } from "@t3tools/shared/leadCards";
import { ActionsJobMap } from "./ActionsJobMap";
import { ActionsStatusIcon, statusLabel } from "./actionsPresentation";
import { ActionsRunControls } from "./ActionsRunControls";
import { ActionsRunThreads } from "./ActionsThreadLink";
import { BuildColumns, type BuildColumn } from "./BuildColumns";
import { CiTestCounts } from "./CiTestCounts";
import { buildJobs, buildStateOf, buildTime, isReleaseRun } from "./builds.logic";
import { jobsAsShown } from "./runControl.logic";

const MAX_FAILED_JOBS = 5;

function FailedLog({ run, job }: { readonly run: PageRun; readonly job: ActionsJob }) {
  const gt = useGT();
  const target = runTarget(run);
  const log = useActionsJobLog({ ...target, input: { ...target.input, jobId: job.id } });
  if (log.data === null) {
    return log.error === null ? (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner size="xs" />
        <T>Reading the log…</T>
      </p>
    ) : (
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          <T>
            The log could not be read. <Var>{log.error}</Var>
          </T>
        </span>
        <Button size="xs" variant="outline" onClick={log.refresh}>
          <T>Retry</T>
        </Button>
      </p>
    );
  }
  if (log.data.lines === null) {
    return (
      <p className="text-xs text-muted-foreground">
        {log.data.truncated ? (
          <T>The log is too long to show here. Open it on GitHub.</T>
        ) : (
          <T>GitHub keeps no log for this job.</T>
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <pre
        // The failure is at the end of the log.
        ref={(element) => {
          element?.scrollTo({ top: element.scrollHeight });
        }}
        // Scrolls by keyboard.
        tabIndex={0}
        role="region"
        aria-label={gt("Log of {job}", { job: job.name })}
        className="m-0 max-h-72 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-5 whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {log.data.lines.join("\n")}
      </pre>
      <p className="text-xs text-muted-foreground">
        <T>The last lines up to the failure, read after the job ended.</T>
      </p>
    </div>
  );
}

function FailedJob({
  run,
  job,
  readLog,
  now,
}: {
  readonly run: PageRun;
  readonly job: ActionsJob;
  readonly readLog: boolean;
  readonly now: number;
}) {
  const resolve = useMessages();
  const [asked, setAsked] = useState(false);
  const step = failedStep(job);
  const duration = jobDuration(job, now);
  const link = webLink(job.url);
  return (
    <li className="flex flex-col gap-2.5 rounded-xl border border-destructive/50 bg-destructive/4 p-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <ActionsStatusIcon status="failed" className="mt-0.5" />
        <div className="min-w-40 flex-1">
          <p className="text-sm font-medium wrap-anywhere">
            {step === null ? (
              job.name
            ) : (
              <T>
                <Var>{job.name}</Var>, step “<Var>{step.name}</Var>”
              </T>
            )}
          </p>
          {duration === null ? null : (
            <p className="text-xs text-muted-foreground">
              <T>
                Stopped after <Var>{formatDuration(duration, resolve)}</Var>
              </T>
            </p>
          )}
        </div>
        {link === null ? null : (
          <Button
            size="sm"
            variant="outline"
            render={<a href={link} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Open full log</T>
          </Button>
        )}
      </div>
      {readLog || asked ? (
        <FailedLog run={run} job={job} />
      ) : (
        <Button size="xs" variant="outline" className="self-start" onClick={() => setAsked(true)}>
          <T>Show the last lines</T>
        </Button>
      )}
    </li>
  );
}

export function ActionsRunDetail({
  run,
  jobs: readJobs,
  truncated,
  jobsError,
  onRetryJobs,
  estimateRun,
  estimates,
  now,
  headingRef,
  onBack,
}: {
  readonly run: PageRun;
  readonly jobs: ReadonlyArray<ActionsJob> | null;
  readonly truncated: boolean;
  readonly jobsError: string | null;
  readonly onRetryJobs: () => void;
  readonly estimateRun: PageRun | null;
  readonly estimates: ReadonlyArray<ActionsJob> | null;
  readonly now: number;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const jobs = readJobs === null ? null : jobsAsShown(run, readJobs);
  const failedId = useId();
  const jobsId = useId();
  const buildsId = useId();
  const builds =
    jobs === null || !isReleaseRun(run)
      ? []
      : RELEASE_BUILD_OS.flatMap((os): ReadonlyArray<BuildColumn> => {
          const own = buildJobs(jobs, os);
          return own.length === 0
            ? []
            : [
                {
                  os,
                  state: buildStateOf(own),
                  live: true,
                  where: own.map(({ name }) => name).join(", "),
                  durationMs: buildTime(own, now),
                  jobs: own,
                },
              ];
        });
  const link = webLink(run.url);
  const failed = jobs === null ? [] : failedJobs(run, jobs);
  const counts = countJobs(jobs ?? []);
  const left = timeLeft(run, estimateRun, now);
  const summary = [
    counts.passed > 0 ? gt("{count} passed", { count: counts.passed }) : null,
    counts.failed > 0 ? gt("{count} failed", { count: counts.failed }) : null,
    counts.running > 0 ? gt("{count} running", { count: counts.running }) : null,
    counts.waiting > 0 ? gt("{count} waiting", { count: counts.waiting }) : null,
    counts.cancelled > 0 ? gt("{count} cancelled", { count: counts.cancelled }) : null,
    counts.skipped > 0 ? gt("{count} skipped", { count: counts.skipped }) : null,
    left === null ? null : gt("about {minutes} min left", { minutes: Math.ceil(left / 60_000) }),
  ].filter((part) => part !== null);
  return (
    <article className="@container/actions-detail flex flex-col gap-4 p-4">
      <Button
        size="sm"
        variant="ghost-muted"
        className="-ml-1 self-start @3xl/actions:hidden"
        onClick={onBack}
      >
        <ArrowLeftIcon aria-hidden />
        <T>All runs</T>
      </Button>
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <ActionsStatusIcon status={run.status} className="mt-1 size-5" />
        <div className="min-w-48 flex-1">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg leading-7 font-semibold wrap-anywhere outline-none"
          >
            {run.title}
          </h2>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {resolve(statusLabel(run.status))} · {run.repository} · {run.workflow}
            {run.branch === null ? null : ` · ${run.branch}`}
            {run.headSha === "" ? null : (
              <>
                {" · "}
                <code>{run.headSha.slice(0, 8)}</code>
              </>
            )}
            {run.attempt > 1 ? ` · ${gt("attempt {attempt}", { attempt: run.attempt })}` : null}
            {" · "}
            {formatRelativeTimeLabel(run.createdAt, now, resolve)}
          </p>
        </div>
        {link === null ? null : (
          <Button
            size="sm"
            variant="outline"
            render={<a href={link} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Open on GitHub</T>
          </Button>
        )}
      </header>

      <ActionsRunControls run={run} jobs={readJobs} />

      <ActionsRunThreads run={run} />

      {failed.length > 0 ? (
        <section aria-labelledby={failedId} className="flex flex-col gap-2">
          <h3 id={failedId} className="text-base font-semibold">
            <T>What failed</T>
          </h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {failed.slice(0, MAX_FAILED_JOBS).map((job, index) => (
              <FailedJob key={job.id} run={run} job={job} readLog={index === 0} now={now} />
            ))}
          </ul>
          {failed.length > MAX_FAILED_JOBS ? (
            <p className="text-xs text-muted-foreground">
              {gt(
                "{count, plural, one {{count} more failed job is listed below.} other {{count} more failed jobs are listed below.}}",
                { count: failed.length - MAX_FAILED_JOBS },
              )}
            </p>
          ) : null}
        </section>
      ) : null}

      {builds.length === 0 ? null : (
        <section aria-labelledby={buildsId} className="flex flex-col gap-2">
          <h3 id={buildsId} className="text-base font-semibold">
            <T context="the apps a release run builds">Builds</T>
          </h3>
          <BuildColumns builds={builds} now={now} />
        </section>
      )}

      {jobs === null ? null : <CiTestCounts key={run.attempt} run={run} jobs={jobs} />}

      <section aria-labelledby={jobsId} className="flex flex-col gap-2">
        <h3 id={jobsId} className="text-base font-semibold">
          <T>Jobs</T>{" "}
          <span className="text-xs font-normal text-muted-foreground">{summary.join(" · ")}</span>
        </h3>
        {jobsError !== null ? (
          <p
            role="status"
            className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
          >
            <span>{jobsError}</span>
            <Button size="xs" variant="outline" onClick={onRetryJobs}>
              <T>Retry</T>
            </Button>
          </p>
        ) : null}
        {jobs === null ? (
          jobsError === null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" />
              <T>Reading the jobs…</T>
            </p>
          ) : null
        ) : jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {isUnfinished(run.status) ? (
              <T>GitHub has not started any job yet.</T>
            ) : (
              <T>This run has no jobs. Open it on GitHub to see why.</T>
            )}
          </p>
        ) : (
          <ActionsJobMap run={run} jobs={jobs} estimates={estimates} now={now} />
        )}
        {truncated ? (
          <p className="text-xs text-muted-foreground">
            <T>This run has more jobs than fit here. Open it on GitHub to see them all.</T>
          </p>
        ) : null}
      </section>
    </article>
  );
}
