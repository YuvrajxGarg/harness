import type { ActionsTestRun, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { refreshActionsTests, useActionsTests } from "~/state/actions";
import { useEnvironment } from "~/state/environments";
import { TestCounts, TestsHeadlineIcon, TestsHeadlineText } from "../actions/ActionsTestsView";
import { DotRow } from "../actions/TestDots";
import {
  cardRun,
  editsBetween,
  runStrip,
  testsHeadline,
  testsPollDelay,
  worstFile,
  type FileChangeItem,
  type TestsHeadline,
} from "../actions/tests.logic";
import { useActionsClock, useActionsPoll, usePageVisible } from "../actions/useActionsClock";
import { useThreadFileChanges } from "../actions/useTestEdits";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import { crewHandoffFor } from "./agents";
import { useVznAgents } from "./useAgentWorkspace";

const CARD_DOTS = 60;

function Footer({
  run,
  previous,
  headline,
  changes,
}: {
  readonly run: ActionsTestRun;
  readonly previous: ActionsTestRun | null;
  readonly headline: TestsHeadline;
  readonly changes: ReadonlyArray<FileChangeItem>;
}) {
  const gt = useGT();
  const file = worstFile(run);
  const done = run.passed + run.failed + run.skipped;
  const edits =
    headline.kind === "working"
      ? headline.edits
      : headline.kind === "passed" && headline.afterRerun && previous !== null
        ? editsBetween(changes, previous.endedAt ?? previous.startedAt, run.startedAt)
        : null;
  return (
    <span className="min-w-0 truncate text-xs text-muted-foreground">
      {run.failed > 0 && file !== null
        ? gt("{count} failed in {file}", { count: run.failed, file })
        : headline.kind === "passed" && headline.afterRerun
          ? gt("Passed on the run after the edits")
          : run.total !== null && run.status === "running"
            ? gt("{done} of {total} done", { done, total: run.total })
            : gt("{count, plural, one {{count} test} other {{count} tests}}", { count: done })}
      {edits !== null ? (
        <>
          {" · "}
          <span className="text-success">+{edits.additions}</span>{" "}
          <span className="text-destructive">−{edits.deletions}</span>
        </>
      ) : null}
    </span>
  );
}

/**
 * The thread's own test run, live, beside the chat: also the runs an agent started in the
 * background, whose output the chat never shows.
 */
export function VznLiveTestsCard({
  environmentId,
  threadId,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
}) {
  const navigate = useNavigate();
  const { agents } = useVznAgents();
  const visible = usePageVisible();
  const served =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.actionsTests === true;
  const target = served ? { environmentId, input: { threadIds: [threadId] } } : null;
  const answer = useActionsTests(target);
  const runs = answer.data?.threads[0]?.runs ?? [];
  const delay = target === null ? null : testsPollDelay([{ runs }], visible);
  useActionsPoll(delay, () => {
    if (target !== null) refreshActionsTests(target);
  });
  const now = useActionsClock(visible ? 30_000 : null);
  const changes = useThreadFileChanges(environmentId, threadId);
  const run = cardRun(runs, now);
  if (run === null) return null;
  const previous = runs.length > 1 && runs.at(-1) === run ? runs.at(-2)! : null;
  const headline = testsHeadline(runs, changes)!;
  const crew = crewHandoffFor(title, agents);
  const { dots } = runStrip(run, CARD_DOTS);
  return (
    <section
      className={cn(
        "mb-2 flex flex-col gap-2 rounded-xl border bg-card px-3 py-2.5",
        run.failed > 0 ? "border-destructive/40" : "border-border",
      )}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5">
          <TestsHeadlineIcon headline={headline} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium" role="status">
            <TestsHeadlineText headline={headline} agent={crew?.agent.label ?? null} />
          </p>
          {crew !== null ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <AgentFace agent={crew.agent} size={14} />
              <span className="truncate">{crew.agent.label}</span>
            </p>
          ) : null}
        </div>
        <TestCounts run={run} />
      </div>
      <DotRow dots={dots} size="sm" className="gap-0.5" />
      <div className="flex items-center gap-2">
        <Footer run={run} previous={previous} headline={headline} changes={changes} />
        <div className="min-w-0 flex-1" />
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            void navigate({
              to: "/actions",
              search: { view: "tests", tests: `${environmentId}:${threadId}` },
            })
          }
        >
          <T>Open tests</T>
        </Button>
      </div>
    </section>
  );
}
