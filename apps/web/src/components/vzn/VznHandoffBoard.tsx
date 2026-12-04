import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightIcon,
  CheckIcon,
  ExternalLinkIcon,
  RotateCcwIcon,
  RotateCwIcon,
} from "lucide-react";
import { useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { usePrimarySettings } from "../../hooks/useSettings";
import { pullRequestEnvironment } from "../../state/pullRequests";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { AgentFace } from "./AgentFace";
import { taskNumber, taskRouteParams, taskTitle, type VznAgent } from "./agents";
import {
  HANDOFF_STAGES,
  HANDOFF_TONE,
  handoffAction,
  handoffsByStage,
  OPEN_PR_PROMPT,
  RETRY_PROMPT,
  type Handoff,
  type HandoffStage,
} from "./handoffs";
import { useResolveThread } from "./useResolveThread";
import { taskState } from "./agents";
import { ActivityPixel } from "./pixel/PixelIcon";
import { VERB_ACTIVITY } from "./pixel/pixelToolActivity";
import { useLiveVerbLabel, useTaskLive } from "./useTaskLive";
import { ApproveButton } from "./VznApprovals";

const SHIPPED_SHOWN = 8;

function useHandoffStageLabel() {
  const gt = useGT();
  return (stage: HandoffStage) =>
    ({
      handed: gt("Handed off"),
      working: gt("Working"),
      "needs-you": gt("Waiting for you"),
      review: gt("In review"),
      shipped: gt("Finished"),
    })[stage];
}

type SendToThread = (
  thread: EnvironmentThreadShell,
  agent: VznAgent,
  text: string,
) => Promise<boolean>;

/** The crew's delegated work as lanes, each card moving right as its thread moves on. */
export function HandoffBoard({
  handoffs,
  threads,
  onSend,
}: {
  readonly handoffs: ReadonlyArray<Handoff>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onSend: SendToThread;
}) {
  const stageLabel = useHandoffStageLabel();
  const lanes = handoffsByStage(handoffs);
  return (
    <div className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-2">
      {HANDOFF_STAGES.map((stage, index) => {
        const all = lanes.get(stage) ?? [];
        const shown = stage === "shipped" ? all.slice(0, SHIPPED_SHOWN) : all;
        return (
          <section
            key={stage}
            aria-label={stageLabel(stage)}
            className="relative flex min-w-52 flex-1 flex-col gap-2 overflow-hidden rounded-xl border bg-muted/30 p-2"
          >
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-0.5"
              style={{ backgroundColor: HANDOFF_TONE[stage] }}
            />
            <header className="flex items-center gap-2 px-1 pt-1 font-mono text-2xs uppercase tracking-widest">
              <span className="text-muted-foreground tabular-nums">0{index + 1}</span>
              <span className="font-medium" style={{ color: HANDOFF_TONE[stage] }}>
                {stageLabel(stage)}
              </span>
              <span className="ml-auto rounded-sm bg-background/60 px-1.5 py-0.5 text-muted-foreground tabular-nums">
                {all.length}
              </span>
            </header>
            <div className="flex flex-col gap-2">
              {shown.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-5 text-center font-mono text-3xs text-muted-foreground uppercase tracking-widest">
                  <T>Empty</T>
                </p>
              ) : (
                shown.map((handoff) => (
                  <HandoffCard
                    // The stage is in the key so a card that moves on arrives with a one-off entrance.
                    key={`${handoff.thread.environmentId}:${handoff.thread.id}:${handoff.stage}`}
                    handoff={handoff}
                    threads={threads}
                    onSend={onSend}
                  />
                ))
              )}
              {all.length > shown.length ? (
                <Link to="/tasks" className="px-1 text-muted-foreground text-xs hover:underline">
                  <T>
                    <Var>{all.length - shown.length}</Var> more in Tasks
                  </T>
                </Link>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Square pips for the four steps a handoff walks through, lit up to where it stands. */
function StageTrack({
  stage,
  stuck,
  size = 6,
}: {
  readonly stage: HandoffStage;
  readonly stuck: boolean;
  readonly size?: number;
}) {
  const steps: ReadonlyArray<HandoffStage> = ["handed", "working", "review", "shipped"];
  // Needing you happens mid-work, so it lights the working pip in its own colour.
  const reached = stage === "needs-you" ? 1 : steps.indexOf(stage);
  const tone = stuck ? HANDOFF_TONE.stuck : HANDOFF_TONE[stage];
  return (
    <span aria-hidden className="inline-flex items-center gap-0.5">
      {steps.map((step, index) => (
        <span
          key={step}
          style={{
            width: size,
            height: size,
            backgroundColor:
              index <= reached ? tone : "color-mix(in srgb, currentColor 14%, transparent)",
            opacity: index < reached ? 0.55 : 1,
          }}
        />
      ))}
    </span>
  );
}

/** "You → Batman" or "Homelander → Batman", in pixel faces. */
function HandoffBaton({
  from,
  agent,
  size = 18,
}: {
  readonly from: Handoff["from"];
  readonly agent: VznAgent | undefined;
  readonly size?: number;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
      {from === "you" ? (
        <span
          className="grid shrink-0 place-items-center rounded-sm bg-foreground/10 font-mono text-4xs text-foreground uppercase"
          style={{ width: size, height: size }}
        >
          <T>You</T>
        </span>
      ) : (
        <AgentFace agent={from} size={size} />
      )}
      <ArrowRightIcon className="size-3 shrink-0 opacity-60" />
      {agent ? <AgentFace agent={agent} size={size} /> : null}
      <span className="truncate">{agent?.label}</span>
    </span>
  );
}

function HandoffCard({
  handoff,
  threads,
  onSend,
}: {
  readonly handoff: Handoff;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onSend: SendToThread;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { timestampFormat } = usePrimarySettings();
  const { thread, agent, stage, stuck, pullRequest } = handoff;
  const live = useTaskLive(thread, stage === "working");
  const verbLabel = useLiveVerbLabel();
  const tone = stuck ? HANDOFF_TONE.stuck : HANDOFF_TONE[stage];
  const snapshot = pullRequest?.snapshot;
  const detail =
    stage === "working"
      ? live
        ? `${verbLabel(live.verb)} · ${live.detail}`
        : gt("Working on it")
      : stuck
        ? (thread.runtime?.lastError?.split("\n")[0] ?? gt("Something went wrong"))
        : stage === "needs-you"
          ? gt("Waiting for your answer")
          : stage === "handed"
            ? gt("Waiting to start")
            : snapshot
              ? gt("PR #{number} · {state}", {
                  number: pullRequest.number,
                  state: snapshot.isDraft ? gt("draft") : snapshot.state,
                })
              : stage === "review"
                ? gt("Finished · ready for review")
                : gt("Finished");
  const open = () =>
    void navigate({ to: "/task/$taskEnvironmentId/$taskId", params: taskRouteParams(thread) });

  return (
    <article
      className="group relative grid animate-step-in gap-2 overflow-hidden rounded-lg border bg-card p-2.5 shadow-xs transition-colors hover:border-foreground/20"
      style={{ boxShadow: `inset 2px 0 0 ${tone}` }}
    >
      <button
        type="button"
        onClick={open}
        className="grid cursor-pointer gap-1.5 text-left"
        aria-label={gt("Open {task}", { task: taskTitle(thread) })}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-3xs text-muted-foreground">
            {gt("TASK-{number}", { number: taskNumber(thread, threads) })}
          </span>
          <StageTrack stage={stage} stuck={stuck} />
        </span>
        <span className="line-clamp-2 text-sm leading-snug">{taskTitle(thread)}</span>
        <HandoffBaton from={handoff.from} agent={agent} />
        <span
          className="truncate text-2xs"
          style={{ color: stuck || stage === "needs-you" ? tone : undefined }}
        >
          {stage === "working" && live ? (
            <ActivityPixel
              activity={VERB_ACTIVITY[live.verb]}
              seed={`${thread.id}:${live.detail}`}
              moving={taskState(thread) === "running"}
              className="me-1.5 align-middle"
            />
          ) : null}
          <span className={stuck || stage === "needs-you" ? undefined : "text-muted-foreground"}>
            {detail}
          </span>
        </span>
        {stage === "working" && live?.progress ? (
          <span className="flex h-1 gap-0.5" aria-hidden>
            {Array.from({ length: live.progress.total }, (_, index) => (
              <span
                key={index}
                className="flex-1"
                style={{
                  backgroundColor:
                    index < live.progress!.done
                      ? tone
                      : "color-mix(in srgb, currentColor 14%, transparent)",
                }}
              />
            ))}
          </span>
        ) : null}
      </button>
      <footer className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-3xs text-muted-foreground tabular-nums">
          {formatShortTimestamp(thread.updatedAt, timestampFormat)}
        </span>
        <HandoffActions handoff={handoff} onSend={onSend} onReview={open} />
      </footer>
    </article>
  );
}

function HandoffActions({
  handoff,
  onSend,
  onReview,
}: {
  readonly handoff: Handoff;
  readonly onSend: SendToThread;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const resolve = useResolveThread();
  const runAction = useAtomCommand(pullRequestEnvironment.runAction, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const { thread, agent, pullRequest } = handoff;
  const action = handoffAction(handoff);

  const run = async (work: () => Promise<boolean>, failure: string) => {
    setBusy(true);
    const ok = await work().finally(() => setBusy(false));
    if (!ok) toastManager.add({ type: "error", title: failure });
  };
  const tag = (resolved: boolean) =>
    run(() => resolve(thread, resolved), gt("Could not update the task"));
  const send = (text: string) =>
    run(
      async () => (agent ? onSend(thread, agent, text) : false),
      gt("Could not message the agent"),
    );
  const merge = () =>
    run(async () => {
      if (!pullRequest) return false;
      const result = await runAction({
        environmentId: thread.environmentId,
        input: {
          projectId: thread.projectId,
          host: pullRequest.host,
          repository: pullRequest.repository,
          number: pullRequest.number,
          action: "merge",
        },
      });
      if (result._tag === "Success") {
        toastManager.add({
          type: "success",
          title: gt("Merged PR #{number}", { number: pullRequest.number }),
        });
      }
      return result._tag === "Success";
    }, gt("Could not merge the pull request"));

  return (
    <span className="flex shrink-0 items-center gap-1">
      {pullRequest ? (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Open PR #{number}", { number: pullRequest.number })}
          onClick={() => void openLink(pullRequest.url).catch(() => undefined)}
        >
          <ExternalLinkIcon />
        </Button>
      ) : null}
      {handoff.stage === "review" || handoff.stage === "handed" ? (
        <Button size="xs" variant="ghost" onClick={onReview}>
          <T>Review</T>
        </Button>
      ) : null}
      {action === "approve" ? <ApproveButton thread={thread} /> : null}
      {action === "retry" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={busy || !agent}
          onClick={() => void send(RETRY_PROMPT)}
        >
          <RotateCwIcon />
          <T>Retry</T>
        </Button>
      ) : null}
      {action === "merge" ? (
        <Button
          size="xs"
          variant={armed ? "default" : "outline"}
          disabled={busy}
          onBlur={() => setArmed(false)}
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            setArmed(false);
            void merge();
          }}
        >
          <PullRequestGlyph.merged />
          {armed ? <T>Confirm merge</T> : <T>Merge</T>}
        </Button>
      ) : null}
      {action === "open-pr" ? (
        <Button
          size="xs"
          variant="outline"
          disabled={busy || !agent}
          onClick={() => void send(OPEN_PR_PROMPT)}
        >
          <PullRequestGlyph.pullRequest />
          <T>Open PR</T>
        </Button>
      ) : null}
      {action === "done" ? (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void tag(true)}>
          <CheckIcon />
          <T>Done</T>
        </Button>
      ) : null}
      {action === "reopen" ? (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Move back to review")}
          disabled={busy}
          onClick={() => void tag(false)}
        >
          <RotateCcwIcon />
        </Button>
      ) : null}
    </span>
  );
}

/** The board shrunk for the agents panel: a pip per task in each lane, and what needs you next. */
export function HandoffPreview({ handoffs }: { readonly handoffs: ReadonlyArray<Handoff> }) {
  const gt = useGT();
  const stageLabel = useHandoffStageLabel();
  const navigate = useNavigate();
  const lanes = handoffsByStage(handoffs);
  const focus = handoffs
    .filter((handoff) => handoff.stage !== "shipped")
    .toSorted((a, b) => focusRank(a) - focusRank(b))
    .slice(0, 3);
  if (handoffs.length === 0) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="flex items-center justify-between px-2 font-medium text-2xs text-muted-foreground uppercase tracking-wide">
        <T>Handoffs</T>
        <Link to="/activity" className="normal-case tracking-normal hover:text-foreground">
          <T>Board</T>
        </Link>
      </h3>
      <Link
        to="/activity"
        aria-label={gt("Open the handoff board")}
        className="mx-1.5 grid grid-cols-5 gap-1 rounded-lg border bg-muted/30 p-1.5 transition-colors hover:border-foreground/20"
      >
        {HANDOFF_STAGES.map((stage) => {
          const list = lanes.get(stage) ?? [];
          return (
            <span key={stage} className="grid content-start gap-1">
              <span className="sr-only">{stageLabel(stage)}</span>
              <span className="h-0.5" style={{ backgroundColor: HANDOFF_TONE[stage] }} />
              <span className="flex min-h-[14px] flex-wrap content-start gap-0.5">
                {list.slice(0, 9).map((handoff) => (
                  <span
                    key={`${handoff.thread.environmentId}:${handoff.thread.id}`}
                    className="size-[5px] animate-step-in"
                    style={{
                      backgroundColor: handoff.stuck ? HANDOFF_TONE.stuck : HANDOFF_TONE[stage],
                    }}
                  />
                ))}
              </span>
              <span className="font-mono text-4xs text-muted-foreground tabular-nums">
                {list.length}
              </span>
            </span>
          );
        })}
      </Link>
      {focus.map((handoff) => (
        <button
          key={`${handoff.thread.environmentId}:${handoff.thread.id}`}
          type="button"
          onClick={() =>
            void navigate({
              to: "/task/$taskEnvironmentId/$taskId",
              params: taskRouteParams(handoff.thread),
            })
          }
          className="grid cursor-pointer gap-1 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
        >
          <span className="flex items-center gap-2">
            <HandoffBaton from={handoff.from} agent={handoff.agent} size={14} />
            <span className="ml-auto shrink-0">
              <StageTrack stage={handoff.stage} stuck={handoff.stuck} size={4} />
            </span>
          </span>
          <span className="truncate text-xs">{taskTitle(handoff.thread)}</span>
        </button>
      ))}
    </section>
  );
}

const FOCUS_ORDER: Record<HandoffStage, number> = {
  "needs-you": 0,
  review: 1,
  working: 2,
  handed: 3,
  shipped: 4,
};
const focusRank = (handoff: Handoff) => FOCUS_ORDER[handoff.stage];

export function handoffCountsLine(
  handoffs: ReadonlyArray<Handoff>,
  gt: ReturnType<typeof useGT>,
): string {
  const lanes = handoffsByStage(handoffs);
  return gt("{working} working · {waiting} need you · {review} to review", {
    working: lanes.get("working")?.length ?? 0,
    waiting: lanes.get("needs-you")?.length ?? 0,
    review: lanes.get("review")?.length ?? 0,
  });
}
