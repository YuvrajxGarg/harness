import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { reportPathWithin } from "@t3tools/shared/leadBlocks";
import { gitHubLinkTarget, type GitHubLinkTarget, type LeadCard } from "@t3tools/shared/leadCards";
import { CARD_REVIEW_OFFSET, cardTapText } from "@t3tools/shared/cardTaps";
import { isSafeScreenshotPath } from "@t3tools/shared/leadPaths";
import { useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageOffIcon,
  RocketIcon,
} from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { useArtifactViewerStore } from "../../artifactViewerStore";
import { useRouteThreadRef } from "../../hooks/useRouteThreadRef";
import { useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { PULL_REQUEST_STATE_PRESENTATION, PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import { crewHandoffFor } from "./agents";
import { ChoiceLine } from "./ChoiceLine";
import {
  beforeAfterPair,
  pullRequestAction,
  pullRequestActionable,
  pullRequestLabel,
  reportViewer,
} from "./leadCards";
import { shipBurst } from "./ShipMoment";
import { useOpenThread, useProjectThread, VznReplyThreadChip } from "./VznReplyThread";
import { VznReleaseSteps } from "./VznReleaseSteps";
import { toastManager } from "../ui/toast";
import { useCardTap } from "./useCardTap";
import { useVznAgents } from "./useAgentWorkspace";

const CARD = "animate-step-in rounded-xl border border-border/70 bg-card/60 px-3.5 py-3";

/** The cards a lead's reply carries, under its 1-3 sentences. */
export function VznLeadCards(props: {
  readonly cards: ReadonlyArray<LeadCard>;
  /** The reply that holds the cards. */
  readonly sourceId: string;
  /** Each card's place in the reply, when some of its cards draw elsewhere. */
  readonly indexes?: ReadonlyArray<number>;
  /** Words each card had no room for, by card; they read as its last lines. */
  readonly more?: ReadonlyArray<ReadonlyArray<string>>;
}) {
  const draw = (card: LeadCard, index: number, key: string) => {
    switch (card.type) {
      case "handoff":
        return <HandoffCard key={key} card={card} />;
      case "done":
        return <DoneCard key={key} card={card} sourceId={props.sourceId} index={index} />;
      case "needs_you":
        return <NeedsYouCard key={key} card={card} sourceId={props.sourceId} index={index} />;
      case "stat":
        return <StatCard key={key} card={card} />;
      case "report":
        return <ReportCard key={key} card={card} />;
      case "review":
        return <ReviewCard key={key} card={card} />;
      case "release":
        return <ReleaseCard key={key} card={card} />;
      case "screenshots":
        return <ScreenshotsCard key={key} card={card} />;
      // VznReplyCards draws these, one per pull request or task.
      case "update":
        return null;
    }
  };
  return (
    <div className="mt-2 grid gap-2" data-lead-cards="">
      {props.cards.map((card, position) => {
        const index = props.indexes?.[position] ?? position;
        // A reply's cards never move, and two of them may read the same.
        const key = `${index}:${card.type}`;
        const more = props.more?.[index] ?? [];
        if (more.length === 0) return draw(card, index, key);
        return (
          <div key={key} className="*:first:rounded-b-none *:first:border-b-0">
            {draw(card, index, key)}
            <ul
              className={cn(
                "grid gap-0.5 rounded-b-xl border border-border/70 border-t-0 bg-card/60 px-3.5 pb-3 text-muted-foreground text-xs",
                card.type === "needs_you" && "border-warning/40",
              )}
              data-lead-card-more=""
            >
              {more.map((line, at) => (
                // oxlint-disable-next-line react/no-array-index-key -- lines never move, and two may read alike
                <li key={at} className="wrap-anywhere">
                  {line}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** A crew member's own name for what an agent called it. */
export function useAgentName() {
  const { agents } = useVznAgents();
  return (name: string) => crewHandoffFor(`[${name}] .`, agents)?.agent.label ?? name;
}

function HandoffCard(props: { readonly card: Extract<LeadCard, { type: "handoff" }> }) {
  const gt = useGT();
  const { agents } = useVznAgents();
  return (
    <article className={CARD} data-lead-card="handoff">
      <p className="mb-2 text-muted-foreground text-xs">{gt("Handed off")}</p>
      <ul className="grid gap-1.5">
        {props.card.items.map((item) => {
          const crew = crewHandoffFor(`[${item.agent}] ${item.task}`, agents);
          const { threadId } = item;
          return (
            <li key={`${item.agent}:${item.task}`} className="flex min-w-0 items-center gap-2">
              {crew ? (
                <AgentFace agent={crew.agent} size={22} animated />
              ) : (
                <BotIcon className="mx-[3px] size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="shrink-0 font-medium text-sm">
                {crew?.agent.label ?? item.agent}
              </span>
              <ProjectThreadText threadId={threadId} text={item.task} />
            </li>
          );
        })}
      </ul>
    </article>
  );
}

interface TappableCardProps<Type extends LeadCard["type"]> {
  readonly card: Extract<LeadCard, { type: Type }>;
  readonly sourceId: string;
  readonly index: number;
}

function DoneCard(props: TappableCardProps<"done">) {
  const gt = useGT();
  const m = useMessages();
  const open = useOpenThread();
  const merge = useCardTap(props.sourceId, props.index);
  const review = useCardTap(props.sourceId, props.index + CARD_REVIEW_OFFSET);
  const mergeLabel = gt("Merge", { $context: "verb, merges a pull request" });
  const reviewLabel = gt("Review", { $context: "verb, reviews a pull request" });
  const { threadId: rawThreadId, pr, link } = props.card;
  // Only a thread in this project links or vouches for a pull request; see inSameProject.
  const shell = useProjectThread(
    rawThreadId === undefined ? undefined : ThreadId.make(rawThreadId),
  );
  const threadId = shell?.id;
  const prState =
    pr === undefined
      ? null
      : (shell?.pullRequests?.find((link) => link.url.replace(/\/$/, "") === pr.replace(/\/$/, ""))
          ?.snapshot?.state ?? null);
  const merged = prState === "merged";
  // Confetti only for a merge seen while the card is on screen, never for an old one.
  const cardRef = useRef<HTMLElement>(null);
  const mergedAtMount = useRef(merged);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the confetti canvas, outside React, once when the PR merges
  useEffect(() => {
    if (merged && !mergedAtMount.current) {
      mergedAtMount.current = true;
      shipBurst(cardRef.current);
    }
  }, [merged]);
  const prLabel = pr === undefined ? null : pullRequestLabel(pr);
  const tapText = (action: "merge" | "review") =>
    cardTapText({ choice: pullRequestAction(action, pr ?? ""), card: props.card.result, threadId });
  return (
    <article ref={cardRef} className={CARD} data-lead-card="done">
      {threadId === undefined ? null : <VznReplyThreadChip threadId={threadId} />}
      <p className="flex items-start gap-2 text-sm">
        <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <span className="wrap-anywhere min-w-0">{props.card.result}</span>
      </p>
      {pr === undefined ? null : (
        <a
          href={pr}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "mt-2 flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs",
            prState === null
              ? "text-muted-foreground"
              : PULL_REQUEST_STATE_PRESENTATION[prState].toneClassName,
          )}
        >
          {prState === null ? (
            <PullRequestGlyph.pullRequest className="size-3.5 shrink-0" aria-hidden />
          ) : (
            (() => {
              const StateIcon = PULL_REQUEST_STATE_PRESENTATION[prState].Icon;
              return <StateIcon className="size-3.5 shrink-0" aria-hidden />;
            })()
          )}
          <span className="font-mono">{prLabel}</span>
          <span className="flex-1" />
          {prState === null ? null : (
            <span>{m(PULL_REQUEST_STATE_PRESENTATION[prState].label)}</span>
          )}
        </a>
      )}
      {link === undefined ? null : <GitHubLinkRow url={link} />}
      <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
        {threadId === undefined ? null : (
          <Button size="xs" variant="outline" onClick={() => open(threadId)}>
            {gt("Open thread")}
          </Button>
        )}
        {pr === undefined || !pullRequestActionable(prState) ? null : (
          <>
            <Button
              size="xs"
              variant={merge.chosen === null ? "outline" : "default"}
              disabled={merge.disabled}
              onClick={() => void merge.tap(0, tapText("merge"))}
            >
              {mergeLabel}
            </Button>
            <Button
              size="xs"
              variant={review.chosen === null ? "outline" : "default"}
              disabled={review.disabled || merge.chosen !== null}
              onClick={() => void review.tap(0, tapText("review"))}
            >
              {reviewLabel}
            </Button>
          </>
        )}
      </div>
      <ChoiceLine label={review.chosen === null ? undefined : reviewLabel} choice={review} />
      <ChoiceLine label={merge.chosen === null ? undefined : mergeLabel} choice={merge} />
    </article>
  );
}

function NeedsYouCard(props: TappableCardProps<"needs_you">) {
  const gt = useGT();
  const open = useOpenThread();
  const choice = useCardTap(props.sourceId, props.index);
  const { chosen, disabled, tap } = choice;
  const { question, options, moreOptions } = props.card;
  const threadId = useProjectThread(
    props.card.threadId === undefined ? undefined : ThreadId.make(props.card.threadId),
  )?.id;
  return (
    <article className={cn(CARD, "border-warning/40")} data-lead-card="needs_you">
      <p className="mb-1 flex items-center gap-1.5 text-warning text-xs">
        <CircleAlertIcon className="size-3.5" aria-hidden />
        {gt("Needs you")}
      </p>
      <p className="text-sm">{question}</p>
      {props.card.link === undefined ? null : <GitHubLinkRow url={props.card.link} />}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((option, index) => (
          <Button
            // oxlint-disable-next-line react/no-array-index-key -- a card's options never move, and two may read the same
            key={index}
            size="xs"
            variant={chosen === index ? "default" : "outline"}
            disabled={disabled}
            onClick={() =>
              void tap(index, cardTapText({ choice: option, card: question, threadId }))
            }
          >
            {chosen === index ? <CheckIcon aria-hidden /> : null}
            {option}
          </Button>
        ))}
        {threadId === undefined ? null : (
          <Button size="xs" variant="ghost" onClick={() => open(threadId)}>
            {gt("Open thread")}
          </Button>
        )}
      </div>
      {moreOptions === undefined || moreOptions.length === 0 ? null : (
        <p className="mt-2 text-muted-foreground text-xs">
          {gt("More options, type one to choose it: {options}", {
            options: moreOptions.join(" · "),
          })}
        </p>
      )}
      <ChoiceLine label={chosen === null ? undefined : options[chosen]} choice={choice} />
    </article>
  );
}

/** Values up to this many characters are drawn big; longer ones are words and need the room. */
const SHORT_STAT = 7;

function StatCard(props: { readonly card: Extract<LeadCard, { type: "stat" }> }) {
  return (
    <article className={CARD} data-lead-card="stat">
      {props.card.title ? (
        <p className="mb-2 text-muted-foreground text-xs">{props.card.title}</p>
      ) : null}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
        {props.card.items.map((item) => (
          // The value and label rows are shared, so both line up across a row of items.
          <div
            key={item.label}
            className="row-span-2 grid min-w-0 grid-rows-subgrid items-baseline gap-y-0.5"
          >
            <dt className="wrap-anywhere order-last text-muted-foreground text-xs">{item.label}</dt>
            <dd
              className={cn(
                "wrap-anywhere font-semibold tabular-nums",
                item.value.length > SHORT_STAT ? "text-base/snug" : "text-xl",
              )}
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

/**
 * A report the lead wrote to a file: its title and one line, opening the file beside the chat.
 * A path outside this chat's project or Space folder stays plain text.
 */
function ReportCard(props: { readonly card: Extract<LeadCard, { type: "report" }> }) {
  const gt = useGT();
  const { threadRef } = use(TimelineRowCtx);
  const viewerHost = useRouteThreadRef();
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(
    threadRef && shell?.projectId
      ? scopeProjectRef(threadRef.environmentId, shell.projectId)
      : null,
  );
  const { title, summary, path } = props.card;
  // The thread's own folder first, then the Space's.
  const roots = [shell?.worktreePath ?? null, project?.workspaceRoot ?? null].filter(
    (candidate) => candidate !== null,
  );
  const root = roots.find((candidate) => reportPathWithin(path, candidate) !== null) ?? null;
  const relative = threadRef ? reportPathWithin(path, root) : null;
  if (threadRef === null || relative === null) {
    return (
      <article className={CARD} data-lead-card="report-unavailable">
        <p className="font-medium text-sm">{title}</p>
        <p className="text-muted-foreground text-xs">{summary}</p>
        <p className="mt-1 text-muted-foreground text-xs">{gt("Can't show this file")}</p>
      </article>
    );
  }
  const inProject = root === project?.workspaceRoot;
  const open = () => {
    if (reportViewer(relative) === "page") {
      const name = relative.split("/").at(-1) ?? title;
      // The Space's own file is the same page its Artifacts list opens.
      const own = inProject && root !== null ? { root } : {};
      useArtifactViewerStore
        .getState()
        .open(viewerHost, { kind: "page", threadRef, path: relative, name, ...own });
    } else {
      useRightPanelStore
        .getState()
        .openFile(
          threadRef,
          inProject && shell?.worktreePath != null
            ? `${root.replace(/\/+$/, "")}/${relative}`
            : relative,
        );
    }
  };
  return (
    <article className={CARD} data-lead-card="report">
      <button
        type="button"
        onClick={open}
        className="flex w-full min-w-0 items-start gap-2.5 text-start"
        aria-label={gt("Open report {title}", { title })}
      >
        <FileTextIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium text-sm">{title}</span>
          <span className="line-clamp-2 text-muted-foreground text-xs">{summary}</span>
          <span className="truncate font-mono text-2xs text-muted-foreground/80">{relative}</span>
        </span>
        <span className="shrink-0 self-center text-xs underline underline-offset-2">
          {gt("Open report")}
        </span>
      </button>
    </article>
  );
}

const VERDICT_BADGE = {
  changes: "warning",
  blocked: "error",
  none: "secondary",
} as const;

/**
 * What an agent concluded in its review. It is the agent's word, so it says so, and it has no
 * merge button: only a done card's linked pull request can be merged from here.
 */
function ReviewCard(props: { readonly card: Extract<LeadCard, { type: "review" }> }) {
  const gt = useGT();
  const open = useOpenThread();
  const { agents } = useVznAgents();
  const { reviewer, verdict, summary, high, medium, low, pr } = props.card;
  const threadId = useProjectThread(
    props.card.threadId === undefined ? undefined : ThreadId.make(props.card.threadId),
  )?.id;
  const crew = crewHandoffFor(`[${reviewer}] ${summary}`, agents);
  const verdictLabels = {
    approve: gt("Looks good", { $context: "an agent's review verdict" }),
    changes: gt("Needs changes", { $context: "an agent's review verdict" }),
    blocked: gt("Blocked", { $context: "an agent's review verdict" }),
  };
  const verdictLabel = verdict === undefined ? gt("No clear verdict") : verdictLabels[verdict];
  // Green only when the agent counted no serious finding, whatever the verdict says.
  const tone =
    verdict !== "approve"
      ? VERDICT_BADGE[verdict ?? "none"]
      : (high ?? 0) > 0 || (medium ?? 0) > 0
        ? "warning"
        : high === 0 && medium === 0
          ? "success"
          : "secondary";
  const counts = [
    high === undefined ? null : { key: "high", text: gt("{count} high", { count: high }) },
    medium === undefined ? null : { key: "medium", text: gt("{count} medium", { count: medium }) },
    low === undefined ? null : { key: "low", text: gt("{count} low", { count: low }) },
  ].filter((entry) => entry !== null);
  return (
    <article className={CARD} data-lead-card="review">
      <p className="mb-2 text-muted-foreground text-xs">
        {gt("Agent review, not a GitHub approval")}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {crew ? (
          <AgentFace agent={crew.agent} size={22} animated />
        ) : (
          <BotIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 truncate font-medium text-sm">
          {crew?.agent.label ?? reviewer}
        </span>
        <Badge variant={tone} size="sm">
          {verdictLabel}
        </Badge>
        {counts.length === 0 ? null : (
          <span className="text-muted-foreground text-xs tabular-nums">
            {counts.map((count) => count.text).join(" · ")}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-sm">{summary}</p>
      {pr === undefined ? null : <GitHubLinkRow url={pr} />}
      {threadId === undefined ? null : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="xs" variant="outline" onClick={() => open(threadId)}>
            {gt("Open thread")}
          </Button>
        </div>
      )}
    </article>
  );
}

const RELEASE_BADGE = {
  progress: "secondary",
  draft: "secondary",
  published: "success",
  failed: "error",
} as const;
const COLLAPSED_CHANGES = 2;

function ReleaseCard(props: { readonly card: Extract<LeadCard, { type: "release" }> }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { version, state, summary, changes = [], link } = props.card;
  const stateLabel = {
    progress: gt("In progress", { $context: "release state" }),
    draft: gt("Draft", { $context: "release state" }),
    published: gt("Published", { $context: "release state" }),
    failed: gt("Failed", { $context: "release state" }),
  }[state];
  const collapsible = changes.length > COLLAPSED_CHANGES + 1;
  const shown = collapsible && !expanded ? changes.slice(0, COLLAPSED_CHANGES) : changes;
  return (
    <article className={cn(CARD, "@container")} data-lead-card="release">
      <p className="mb-2 text-muted-foreground text-xs">{gt("Reported by the agent")}</p>
      <div className="flex min-w-0 items-center gap-2">
        <RocketIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate font-medium text-sm">
          {gt("Release {name}", { name: version })}
        </span>
        <Badge variant={RELEASE_BADGE[state]} size="sm">
          {stateLabel}
        </Badge>
      </div>
      <p className="mt-1.5 text-sm">{summary}</p>
      <VznReleaseSteps card={props.card} />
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
      {props.card.pr === undefined ? null : <GitHubLinkRow url={props.card.pr} />}
      {link === undefined ? null : <GitHubLinkRow url={link} />}
    </article>
  );
}

/**
 * Small thumbnails of images in a thread's own checkout; a click opens the image viewer. The server
 * checks that the thread is in this project and the file is an image inside its checkout, so an
 * image it won't sign shows a quiet placeholder.
 */
function ScreenshotsCard(props: { readonly card: Extract<LeadCard, { type: "screenshots" }> }) {
  const gt = useGT();
  const { threadRef, activeThreadEnvironmentId, onImageExpand } = use(TimelineRowCtx);
  const sourceThreadId =
    props.card.threadId === undefined ? undefined : ThreadId.make(props.card.threadId);
  const pair = beforeAfterPair(props.card.items);
  const items = pair ?? props.card.items;
  const resources =
    threadRef === null
      ? []
      : items.map((item) =>
          isSafeScreenshotPath(item.path)
            ? {
                _tag: "lead-screenshot" as const,
                threadId: threadRef.threadId,
                ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
                path: item.path,
              }
            : null,
        );
  const environmentId = threadRef === null ? null : activeThreadEnvironmentId;
  const [first, second, third, fourth] = resources;
  // A card holds at most four images.
  const states = [
    useAssetUrlState(environmentId, first ?? null),
    useAssetUrlState(environmentId, second ?? null),
    useAssetUrlState(environmentId, third ?? null),
    useAssetUrlState(environmentId, fourth ?? null),
  ];
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const images = items.map((item, index) => {
    const state = states[index];
    const url = state?._tag === "Success" && !failed.has(state.url) ? state.url : null;
    const loading = resources[index] != null && state?._tag === "Loading";
    return { ...item, index, url, loading };
  });
  const expand = (index: number) => {
    const viewable = images.filter((image) => image.url !== null);
    onImageExpand({
      images: viewable.map((image) => {
        const resource = resources[image.index];
        return {
          src: image.url,
          name: image.label,
          actionsSource: {
            kind: "image" as const,
            name: image.path.split("/").at(-1) ?? image.label,
            src: image.url,
            ...(resource == null
              ? {}
              : { asset: { environmentId: activeThreadEnvironmentId, resource } }),
          },
        };
      }),
      index: viewable.findIndex((image) => image.index === index),
    });
  };
  return (
    <article className={CARD} data-lead-card="screenshots">
      <p className="mb-2 text-muted-foreground text-xs">{props.card.title ?? gt("Screenshots")}</p>
      <div
        className={cn(
          "grid gap-2",
          pair === null ? "grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]" : "grid-cols-2",
        )}
        data-screenshots-compare={pair === null ? undefined : ""}
      >
        {images.map((image) => {
          const { url } = image;
          const frame = cn(
            "block w-full overflow-hidden rounded-lg border border-border/60 bg-muted/40",
            pair === null ? "h-20" : "h-32",
          );
          return (
            <figure key={image.index} className="grid min-w-0 gap-1">
              {image.loading ? (
                <span
                  className={frame}
                  role="img"
                  aria-label={gt("Loading {name}", { name: image.label })}
                  data-screenshot-loading=""
                />
              ) : url === null ? (
                <span
                  className={cn(
                    frame,
                    "flex flex-col items-center justify-center gap-1 px-2 text-center text-2xs text-muted-foreground",
                  )}
                  role="img"
                  aria-label={gt("{name} is not available", { name: image.label })}
                  data-screenshot-missing=""
                >
                  <ImageOffIcon className="size-4 text-muted-foreground/60" aria-hidden />
                  {gt("Can't show this file")}
                </span>
              ) : (
                <button
                  type="button"
                  className={cn(
                    frame,
                    "outline-none hover:border-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  )}
                  aria-label={gt("Open {name}", { name: image.label })}
                  onClick={() => expand(image.index)}
                >
                  <img
                    src={url}
                    alt={image.label}
                    loading="lazy"
                    draggable={false}
                    className="size-full object-cover object-top"
                    onError={() => setFailed((current) => new Set(current).add(url))}
                  />
                </button>
              )}
              <figcaption className="truncate text-muted-foreground text-xs">
                {image.label}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </article>
  );
}

/**
 * A release, tag, commit or Actions run on GitHub, by a short name. It opens in the browser through
 * the app's shell, which only passes web links; the card's schema already allows only github.com.
 */
function GitHubLinkRow(props: { readonly url: string }) {
  const gt = useGT();
  const target = gitHubLinkTarget(props.url);
  if (target === null) return null;
  const label = gitHubLinkName(gt, target);
  return (
    <a
      href={props.url}
      target="_blank"
      rel="noopener noreferrer"
      data-lead-card-link=""
      onClick={(event) => {
        const api = readLocalApi();
        if (api === undefined) return;
        event.preventDefault();
        void api.shell.openExternal(props.url).catch((error: unknown) => {
          toastManager.add({
            type: "error",
            title: gt("Could not open the link"),
            description: error instanceof Error ? error.message : undefined,
          });
        });
      }}
      className="mt-2 flex min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-muted-foreground text-xs hover:text-foreground"
    >
      <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate font-medium">{label}</span>
      {target.kind === "repo" ? null : (
        <span className="min-w-0 truncate font-mono text-muted-foreground/80">{target.repo}</span>
      )}
    </a>
  );
}

function gitHubLinkName(gt: ReturnType<typeof useGT>, target: GitHubLinkTarget): string {
  const { name } = target;
  switch (target.kind) {
    case "release":
      return name === null ? gt("Release") : gt("Release {name}", { name });
    case "releases":
      return gt("Releases");
    case "tree":
      return name === null ? gt("Code") : gt("Code at {name}", { name });
    case "tags":
      return gt("Tags");
    case "commit":
      return name === null ? gt("Commit") : gt("Commit {name}", { name });
    case "commits":
      return name === null ? gt("Commits") : gt("Commits on {name}", { name });
    case "run":
      return name === null
        ? gt("Workflow run")
        : gt("Run {name}", { name, $context: "a GitHub Actions workflow run" });
    case "pull":
      return name === null ? gt("Pull request") : gt("Pull request #{name}", { name });
    case "issue":
      return name === null ? gt("Issue") : gt("Issue #{name}", { name });
    case "compare":
      return name === null ? gt("Compare") : gt("Compare {name}", { name });
    case "repo":
      return target.repo;
  }
}

/** A task title that opens its thread when that thread is in this project, else plain text. */
function ProjectThreadText(props: {
  readonly threadId: string | undefined;
  readonly text: string;
}) {
  const open = useOpenThread();
  const shell = useProjectThread(
    props.threadId === undefined ? undefined : ThreadId.make(props.threadId),
  );
  if (shell === null) {
    return <span className="min-w-0 truncate text-muted-foreground text-sm">{props.text}</span>;
  }
  return (
    <button
      type="button"
      onClick={() => open(shell.id)}
      className="min-w-0 truncate text-start text-muted-foreground text-sm underline decoration-muted-foreground/40 underline-offset-2 hover:text-foreground"
    >
      {props.text}
    </button>
  );
}
