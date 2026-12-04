import type { ActionsTestRun, ActionsTestThread, EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CircleCheckIcon, CircleXIcon, FlaskConicalIcon, PencilIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { refreshActionsTestsOf, useActionsTestsOf } from "~/state/actions";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Spinner } from "../ui/spinner";
import { AgentFace } from "../vzn/AgentFace";
import { crewHandoffFor, taskTitle } from "../vzn/agents";
import { useVznAgents } from "../vzn/useAgentWorkspace";
import { ActionsStatusIcon } from "./actionsPresentation";
import { DotsLegend, PerSecondChart, RunTimeline, TestRow } from "./TestDots";
import {
  FIRST_ROWS,
  editsBetween,
  failedIn,
  groupByFolder,
  shortName,
  testsHeadline,
  testsPollDelay,
  type TestsHeadline,
} from "./tests.logic";
import { useActionsClock, useActionsPoll, usePageVisible } from "./useActionsClock";
import { useThreadFileChanges } from "./useTestEdits";

export interface TestsThread extends ActionsTestThread {
  readonly environmentId: EnvironmentId;
  readonly runs: ReadonlyArray<ActionsTestRun>;
}

const testsThreadKey = (thread: Pick<TestsThread, "environmentId" | "threadId">) =>
  `${thread.environmentId}:${thread.threadId}`;

/** The words at the top of a thread's tests; the counts sit beside them. */
export function TestsHeadlineText({
  headline,
  agent,
}: {
  readonly headline: TestsHeadline;
  readonly agent: string | null;
}) {
  const gt = useGT();
  switch (headline.kind) {
    case "running":
      return <T>Running tests</T>;
    case "working":
      return agent === null
        ? gt("Working on {count, plural, one {{count} failed test} other {{count} failed tests}}", {
            count: headline.failed,
          })
        : gt(
            "{agent} is working on {count, plural, one {{count} failed test} other {{count} failed tests}}",
            { agent, count: headline.failed },
          );
    case "failed":
      return gt("{count, plural, one {{count} test failed} other {{count} tests failed}}", {
        count: headline.failed,
      });
    case "passed":
      return <T>All tests passed</T>;
    case "interrupted":
      return <T>Tests stopped before the end</T>;
  }
}

export function TestsHeadlineIcon({ headline }: { readonly headline: TestsHeadline }) {
  switch (headline.kind) {
    case "running":
      return <ActionsStatusIcon status="running" hidden />;
    case "working":
      return <PencilIcon aria-hidden className="size-4 shrink-0 text-warning" />;
    case "failed":
      return <CircleXIcon aria-hidden className="size-4 shrink-0 text-destructive" />;
    case "passed":
      return <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-success" />;
    case "interrupted":
      return <CircleXIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
}

export function TestCounts({ run }: { readonly run: ActionsTestRun }) {
  const gt = useGT();
  return (
    <span className="text-sm tabular-nums">
      <span className="text-success">{gt("{count} passed", { count: run.passed })}</span>
      {run.failed > 0 ? (
        <>
          {" · "}
          <span className="text-destructive">{gt("{count} failed", { count: run.failed })}</span>
        </>
      ) : null}
    </span>
  );
}

function ThreadTests({
  thread,
  now,
  grouped,
}: {
  readonly thread: TestsThread;
  readonly now: number;
  readonly grouped: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { agents } = useVznAgents();
  const [all, setAll] = useState(false);
  const changes = useThreadFileChanges(thread.environmentId, thread.threadId);
  const latest = thread.runs.at(-1)!;
  const previous = thread.runs.length > 1 ? thread.runs.at(-2)! : null;
  const headline = testsHeadline(thread.runs, changes)!;
  const crew = crewHandoffFor(thread.title, agents);
  const running = latest.status === "running";
  // While the agent edits, the files it is not working on step back.
  const dimmed = headline.kind === "working";
  const rows: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly title: string;
    readonly results: string;
    readonly total: number | null;
    readonly failed: number;
    readonly durationMs: number;
  }> = grouped
    ? groupByFolder(latest.files).map((folder) => ({
        key: folder.name,
        name: `${folder.name}/`,
        title: gt("{count, plural, one {{count} file} other {{count} files}} in {folder}", {
          count: folder.files,
          folder: folder.name,
        }),
        results: folder.results,
        total: folder.total,
        failed: folder.failed,
        durationMs: folder.durationMs,
      }))
    : latest.files.map((file) => ({
        key: file.name,
        name: shortName(file.name),
        title: file.name,
        results: file.results,
        total: file.total,
        failed: failedIn(file),
        durationMs: file.durationMs,
      }));
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <section
      aria-labelledby={`tests-${thread.threadId}`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
    >
      <header className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className="mt-0.5">
          <TestsHeadlineIcon headline={headline} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`tests-${thread.threadId}`} className="text-sm font-semibold">
            <TestsHeadlineText headline={headline} agent={crew?.agent.label ?? null} />
          </h2>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {crew !== null ? <AgentFace agent={crew.agent} size={14} /> : null}
            <span className="truncate">{taskTitle(thread)}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-0.5">
          <TestCounts run={latest} />
          {latest.total !== null && running ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {gt("{done} of {total} done", {
                done: latest.passed + latest.failed + latest.skipped,
                total: latest.total,
              })}
            </span>
          ) : null}
        </div>
      </header>
      <PerSecondChart run={latest} />
      <RunTimeline
        previous={previous}
        latest={latest}
        editsBefore={
          previous === null
            ? null
            : editsBetween(changes, previous.endedAt ?? previous.startedAt, latest.startedAt)
        }
        editsAfter={headline.kind === "working" ? headline.edits : null}
        now={now}
      />
      {latest.files.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No test file has started yet.</T>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={gt("Test files")}>
          {shown.map((row) => (
            <TestRow
              key={row.key}
              name={row.name}
              title={row.title}
              results={row.results}
              total={row.total}
              running={running}
              failed={row.failed}
              durationMs={row.durationMs}
              dimmed={dimmed}
            />
          ))}
        </ul>
      )}
      {rows.length > shown.length ? (
        <Button size="sm" variant="ghost-muted" className="self-start" onClick={() => setAll(true)}>
          {gt("Show {count} more", { count: rows.length - shown.length })}
        </Button>
      ) : null}
      {latest.failures.length > 0 ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt("{count, plural, one {{count} failed test} other {{count} failed tests}}", {
              count: latest.failures.length,
            })}
          </summary>
          <ul className="mt-2 flex list-none flex-col gap-1 p-0">
            {latest.failures.map((failure, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- two tests may share a name
              <li key={index} className="wrap-anywhere">
                <span className="font-mono text-muted-foreground">{shortName(failure.file)}</span>{" "}
                {failure.name}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {latest.capped ? (
        <p className="text-xs text-muted-foreground">
          <T>This run wrote too many results; the rest show only as counts when it ends.</T>
        </p>
      ) : null}
      <footer className="flex flex-wrap items-center justify-between gap-2">
        <DotsLegend />
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(thread),
            })
          }
        >
          <T>Open thread</T>
        </Button>
      </footer>
    </section>
  );
}

function TestsEmpty({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FlaskConicalIcon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Agents' local test runs, one card per thread, live while the page is on screen. */
export function ActionsTestsView({
  environmentIds,
  selected,
  grouped,
  onGroupedChange,
  onSelect,
}: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly selected: string | undefined;
  readonly grouped: boolean;
  readonly onGroupedChange: (grouped: boolean) => void;
  readonly onSelect: (key: string | undefined) => void;
}) {
  const gt = useGT();
  const visible = usePageVisible();
  const answers = useActionsTestsOf(environmentIds);
  const threads: ReadonlyArray<TestsThread> = answers
    .flatMap(({ environmentId, data }) =>
      (data?.threads ?? []).flatMap((thread) =>
        thread.runs === null || thread.runs.length === 0
          ? []
          : [{ ...thread, environmentId, runs: thread.runs }],
      ),
    )
    .toSorted((left, right) => right.runs.at(-1)!.startedAt - left.runs.at(-1)!.startedAt);
  const delay = testsPollDelay(threads, visible);
  const now = useActionsClock(visible && delay === 1_000 ? 1_000 : null);
  useActionsPoll(delay, () => refreshActionsTestsOf(environmentIds));
  const loading = answers.every(({ data }) => data === null);

  if (environmentIds.length === 0) {
    return (
      <TestsEmpty title={gt("Tests need a newer VZN server")}>
        <T>Update the VZN server of this environment to see agents' tests live.</T>
      </TestsEmpty>
    );
  }
  if (loading) {
    return (
      <div
        role="status"
        className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Spinner size="sm" />
        <T>Reading test runs…</T>
      </div>
    );
  }
  if (threads.length === 0) {
    return (
      <TestsEmpty title={gt("No test runs today")}>
        <T>
          When an agent runs Vitest in a VZN thread, even in the background, its tests show here one
          by one.
        </T>
      </TestsEmpty>
    );
  }
  const chosen = threads.filter(
    (thread) => selected === undefined || testsThreadKey(thread) === selected,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={gt("Threads")} className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant={selected === undefined ? "secondary" : "ghost-muted"}
            aria-pressed={selected === undefined}
            onClick={() => onSelect(undefined)}
          >
            <T>All threads</T>
          </Button>
          {threads.map((thread) => (
            <Button
              key={testsThreadKey(thread)}
              size="sm"
              variant={selected === testsThreadKey(thread) ? "secondary" : "ghost-muted"}
              aria-pressed={selected === testsThreadKey(thread)}
              className="max-w-56"
              onClick={() => onSelect(testsThreadKey(thread))}
            >
              <span className="truncate">{taskTitle(thread)}</span>
            </Button>
          ))}
        </div>
        <div className="min-w-0 flex-1" />
        <div
          role="group"
          aria-label={gt("Show tests by")}
          className="flex gap-0.5 rounded-lg bg-input/40 p-0.5"
        >
          <Button
            size="xs"
            variant={grouped ? "ghost-muted" : "secondary"}
            aria-pressed={!grouped}
            onClick={() => onGroupedChange(false)}
          >
            <T context="show tests one row per file">Files</T>
          </Button>
          <Button
            size="xs"
            variant={grouped ? "secondary" : "ghost-muted"}
            aria-pressed={grouped}
            onClick={() => onGroupedChange(true)}
          >
            <T context="show tests grouped by folder">Folders</T>
          </Button>
        </div>
      </div>
      <p className={cn("text-xs text-muted-foreground")}>
        <T>
          Live from the test reporter on this computer, one result per test. Each thread keeps its
          last two runs.
        </T>
      </p>
      {chosen.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>This thread has no recent test runs.</T>
        </p>
      ) : (
        chosen.map((thread) => (
          <ThreadTests key={testsThreadKey(thread)} thread={thread} now={now} grouped={grouped} />
        ))
      )}
    </div>
  );
}
