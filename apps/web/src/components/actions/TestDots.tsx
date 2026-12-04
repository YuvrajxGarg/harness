import type { ActionsTestRun } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { dotsOf, type TestDot, type TestEdits } from "./tests.logic";

const DOT_CLASS: Record<TestDot, string> = {
  p: "rounded-full bg-success",
  // Red and green are hard to tell apart for some people, so a failure is also a diamond.
  f: "rotate-45 rounded-[1px] bg-destructive",
  r: "rounded-full bg-success ring-2 ring-destructive/70 ring-offset-1 ring-offset-background",
  s: "rounded-full bg-muted-foreground/30",
  n: "rounded-full bg-muted-foreground motion-safe:visible-animate-pulse",
  w: "rounded-full bg-muted-foreground/20",
};

function Dot({ dot, size = "md" }: { readonly dot: TestDot; readonly size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      ref={dot === "n" ? observeVisibleAnimation : undefined}
      className={cn(
        "inline-block shrink-0",
        size === "md" ? "size-2" : "size-1.5",
        dot === "f" && (size === "md" ? "size-2.5" : "size-2"),
        DOT_CLASS[dot],
      )}
    />
  );
}

/** The dots of one file or folder. The words beside it say the counts, so dots are not read out. */
export function DotRow({
  dots,
  size = "md",
  className,
}: {
  readonly dots: ReadonlyArray<TestDot>;
  readonly size?: "sm" | "md";
  readonly className?: string;
}) {
  return (
    <span aria-hidden className={cn("flex flex-wrap items-center gap-1", className)}>
      {dots.map((dot, index) => (
        // Dots never move: a finished test keeps its place.
        // oxlint-disable-next-line react/no-array-index-key -- a dot is its position
        <Dot key={index} dot={dot} size={size} />
      ))}
    </span>
  );
}

export function TestRow({
  name,
  title,
  results,
  total,
  running,
  failed,
  durationMs,
  dimmed,
}: {
  readonly name: string;
  readonly title: string;
  readonly results: string;
  readonly total: number | null;
  readonly running: boolean;
  readonly failed: number;
  readonly durationMs: number;
  readonly dimmed: boolean;
}) {
  const gt = useGT();
  const { dots, perDot } = dotsOf({ results, total }, running);
  const done = results.length;
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-1.5 max-sm:grid-cols-[minmax(0,1fr)_auto]",
        dimmed && failed === 0 && "opacity-50",
      )}
    >
      <span className="min-w-0 truncate font-mono text-xs leading-4">
        <span aria-hidden className={cn(failed > 0 && "font-semibold")}>
          {name}
        </span>
        <span className="sr-only">{title}</span>
      </span>
      <span className="min-w-0 max-sm:col-span-2 max-sm:row-start-2">
        {total === null && done === 0 ? (
          <span className="text-xs text-muted-foreground">
            <T>Counting…</T>
          </span>
        ) : (
          <DotRow dots={dots} />
        )}
        <span className="sr-only">
          {gt("{done} of {total} done, {failed} failed", {
            done,
            total: total ?? done,
            failed,
          })}
        </span>
      </span>
      <span
        className={cn(
          "text-right text-xs tabular-nums max-sm:col-start-2 max-sm:row-start-1",
          failed > 0 ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {failed > 0
          ? gt("{count} failed", { count: failed })
          : durationMs > 0
            ? formatDuration(durationMs)
            : null}
        {perDot > 1 ? (
          <span className="block text-3xs text-muted-foreground">
            {gt("{count} tests a dot", { count: perDot })}
          </span>
        ) : null}
      </span>
    </li>
  );
}

export function DotsLegend() {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <T>One dot is one test.</T>
      <span className="inline-flex items-center gap-1.5">
        <Dot dot="f" />
        <T>Failed, a diamond</T>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Dot dot="r" />
        <T>Failed, then passed</T>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Dot dot="w" />
        <T>Not run yet</T>
      </span>
    </p>
  );
}

const CHART_WIDTH = 600;
const CHART_HEIGHT = 80;

/** Tests finished each second. Drawn once per answer: nothing moves between them. */
export function PerSecondChart({ run }: { readonly run: ActionsTestRun }) {
  const gt = useGT();
  const values = run.perSecond;
  if (values.length < 2) return null;
  const peak = Math.max(1, ...values);
  const step = CHART_WIDTH / (values.length - 1);
  const points = values
    .map(
      (value, index) =>
        `${(index * step).toFixed(1)},${(CHART_HEIGHT - (value / peak) * (CHART_HEIGHT - 4)).toFixed(1)}`,
    )
    .join(" ");
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="flex justify-between text-xs text-muted-foreground">
        <T>Tests finished per second</T>
        <span className="tabular-nums">{gt("peak {count}/s", { count: peak })}</span>
      </figcaption>
      <svg
        role="img"
        aria-label={gt("Up to {count} tests finished in a second", { count: peak })}
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-16 w-full text-info"
      >
        <polygon
          points={`0,${CHART_HEIGHT} ${points} ${CHART_WIDTH},${CHART_HEIGHT}`}
          className="fill-current opacity-15"
        />
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </figure>
  );
}

function Segment({
  grow,
  tone,
  children,
}: {
  readonly grow: number;
  readonly tone: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1" style={{ flexGrow: grow, flexBasis: 0 }}>
      <span className={cn("h-1 rounded-full", tone)} />
      <span className="truncate text-xs">{children}</span>
    </div>
  );
}

const runTone = (run: ActionsTestRun) =>
  run.status === "failed"
    ? "bg-destructive"
    : run.status === "passed"
      ? "bg-success"
      : run.status === "running"
        ? "bg-info"
        : "bg-muted-foreground/40";

/**
 * The runs and the agent's edits between them, in order. Edits after a failed run are only
 * edits: whether they fixed anything shows when the next run passes.
 */
export function RunTimeline({
  previous,
  latest,
  editsBefore,
  editsAfter,
  now,
}: {
  readonly previous: ActionsTestRun | null;
  readonly latest: ActionsTestRun;
  readonly editsBefore: TestEdits | null;
  readonly editsAfter: TestEdits | null;
  readonly now: number;
}) {
  const gt = useGT();
  const length = (run: ActionsTestRun) => Math.max(1, (run.endedAt ?? now) - run.startedAt);
  const counts = (run: ActionsTestRun) =>
    run.failed > 0
      ? gt("{passed} passed, {failed} failed", { passed: run.passed, failed: run.failed })
      : gt("{passed} passed", { passed: run.passed });
  const edits = (edit: TestEdits) => (
    <>
      <strong className="font-medium">
        <T>Edits</T>
      </strong>{" "}
      <span className="text-muted-foreground">
        {edit.files.length === 1
          ? edit.files[0]!.name.slice(edit.files[0]!.name.lastIndexOf("/") + 1)
          : gt("{count} files", { count: edit.files.length })}
      </span>{" "}
      <span className="text-success">+{edit.additions}</span>{" "}
      <span className="text-destructive">−{edit.deletions}</span>
    </>
  );
  const total = (previous === null ? 0 : length(previous)) + length(latest);
  const share = (value: number) => Math.max(0.2, value / total);
  return (
    <div className="flex gap-2" role="group" aria-label={gt("Runs and edits")}>
      {previous !== null ? (
        <Segment grow={share(length(previous))} tone={runTone(previous)}>
          <strong className="font-medium">
            <T>Run 1</T>
          </strong>{" "}
          <span className="text-muted-foreground">{counts(previous)}</span>
        </Segment>
      ) : null}
      {previous !== null && editsBefore !== null ? (
        <Segment grow={0.25} tone="bg-warning">
          {edits(editsBefore)}
        </Segment>
      ) : null}
      <Segment grow={share(length(latest))} tone={runTone(latest)}>
        <strong className="font-medium">{previous === null ? <T>Run 1</T> : <T>Run 2</T>}</strong>{" "}
        <span className="text-muted-foreground">
          {latest.status === "running" ? (
            <T>
              <Var>{formatDuration(length(latest))}</Var> so far
            </T>
          ) : (
            counts(latest)
          )}
        </span>
      </Segment>
      {editsAfter !== null ? (
        <Segment grow={0.25} tone="bg-warning">
          {edits(editsAfter)}
        </Segment>
      ) : null}
    </div>
  );
}
