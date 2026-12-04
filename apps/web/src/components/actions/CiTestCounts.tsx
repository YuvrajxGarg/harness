import type { ActionsJob } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { useActionsJobLogsOf } from "~/state/actions";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { runTarget, type PageRun } from "./actions.logic";
import { ciTotals, isTestJob } from "./tests.logic";

/** Logs are read only when asked: a whole run's logs are many megabytes. */
const MAX_JOBS = 20;

function CountsText({
  counts,
}: {
  readonly counts: { readonly passed: number; readonly failed: number; readonly files: number };
}) {
  const gt = useGT();
  return (
    <span className="tabular-nums">
      <span className="text-success">{gt("{count} passed", { count: counts.passed })}</span>
      {counts.failed > 0 ? (
        <>
          {" · "}
          <span className="text-destructive">{gt("{count} failed", { count: counts.failed })}</span>
        </>
      ) : null}
      <span className="text-muted-foreground">
        {" · "}
        {gt("{count, plural, one {{count} file} other {{count} files}}", { count: counts.files })}
      </span>
    </span>
  );
}

function JobsCounts({
  run,
  jobs,
}: {
  readonly run: PageRun;
  readonly jobs: ReadonlyArray<ActionsJob>;
}) {
  const gt = useGT();
  const target = runTarget(run);
  const logs = useActionsJobLogsOf(
    jobs.map((job) => ({ ...target, input: { ...target.input, jobId: job.id } })),
  );
  const total = ciTotals(logs.map((log) => log.data?.tests ?? null));
  return (
    <>
      {total !== null ? (
        <p className="text-sm">
          <CountsText counts={total} />
        </p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={gt("Test counts per job")}>
        {jobs.map((job, index) => {
          const log = logs[index]!;
          const tests = log.data?.tests ?? null;
          const counts = ciTotals([tests]);
          return (
            <li
              key={job.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs"
            >
              <span className="min-w-0 truncate">{job.name}</span>
              {log.data === null ? (
                log.failed ? (
                  <span className="text-muted-foreground">
                    <T>The log could not be read.</T>
                  </span>
                ) : (
                  <Spinner size="xs" />
                )
              ) : counts === null ? (
                <span className="text-muted-foreground">
                  <T>No test counts in its log</T>
                </span>
              ) : (
                <CountsText counts={counts} />
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Test counts of a CI run, from the logs of its finished test jobs. */
export function CiTestCounts({
  run,
  jobs,
}: {
  readonly run: PageRun;
  readonly jobs: ReadonlyArray<ActionsJob>;
}) {
  const gt = useGT();
  const id = useId();
  const [asked, setAsked] = useState(false);
  const testJobs = jobs.filter(isTestJob).slice(0, MAX_JOBS);
  if (testJobs.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-base font-semibold">
        <T context="the tests a CI run ran">Tests</T>
      </h3>
      {asked ? (
        <JobsCounts run={run} jobs={testJobs} />
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {gt(
              "{count, plural, one {Counts come from the log of {count} finished test job.} other {Counts come from the logs of {count} finished test jobs.}}",
              { count: testJobs.length },
            )}
          </span>
          <Button size="xs" variant="outline" onClick={() => setAsked(true)}>
            <T>Read test counts</T>
          </Button>
        </div>
      )}
    </section>
  );
}
