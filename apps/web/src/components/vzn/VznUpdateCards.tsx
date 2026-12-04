import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type ThreadPullRequestLink } from "@t3tools/contracts";
import { CARD_REVIEW_OFFSET, cardTapText } from "@t3tools/shared/cardTaps";
import { gitHubLinkTarget, type LeadCard, type ReviewCard } from "@t3tools/shared/leadCards";
import { pullRequestKey } from "@t3tools/shared/pullRequestLine";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { msg, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  EyeIcon,
  HammerIcon,
  ListChecksIcon,
  PackageIcon,
  WrenchIcon,
} from "lucide-react";
import { use, useEffect, useRef, useState, type MouseEvent } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { formatShortTimestamp } from "../../timestampFormat";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { PullRequestCopyableCode } from "../pullRequest/PullRequestCopyableCode";
import { PULL_REQUEST_STATE_PRESENTATION, PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { RelativeTime } from "../RelativeTime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import { crewHandoffFor } from "./agents";
import { threadLane } from "./lanes";
import { pullRequestAction } from "./leadCards";
import { liveCardState, standingReviews, type LiveCardState } from "./liveCardState";
import { shipBurst } from "./ShipMoment";
import { ChoiceLine } from "./ChoiceLine";
import { useAgentName, VznLeadCards } from "./VznLeadCards";
import { useCardTap } from "./useCardTap";
import { CardNext, CardSteps, checksCounts, useChecksText, type CardStep } from "./VznCardSteps";
import { useOpenThread, useProjectThread, useReportsToLead } from "./VznReplyThread";
import { useVznAgents } from "./useAgentWorkspace";
import { useUpdateIndex } from "./UpdateIndexContext";
import {
  buildUpdateIndex,
  foldsIntoGroup,
  linkKey,
  mentionCards,
  type LineMention,
  type Mention,
  type MentionCard,
  type MessageGroup,
  type UpdateGroup,
} from "./updateIndex";

const LIVE_CARD =
  "group/live @container relative animate-step-in rounded-xl border border-border/70 bg-card/60 px-3.5 py-3 outline-none motion-reduce:animate-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * A finished reply's cards. Each pull request, task and release it mentions draws once: the live
 * card when this is the newest message about it, else one line that leads there.
 */
export function VznReplyCards(props: {
  readonly messageId: string;
  readonly createdAt: string;
  readonly cards: ReadonlyArray<LeadCard>;
  readonly line: LineMention | null;
  /** Words each card had no room for, by card. */
  readonly more?: ReadonlyArray<ReadonlyArray<string>>;
  /** Only the update cards, for a reply that folds into one row. */
  readonly updatesOnly?: boolean;
}) {
  const { threadRef } = use(TimelineRowCtx);
  const context = useUpdateIndex();
  const own = context?.index.byMessage.get(props.messageId);
  // A reply outside a timeline, or not in its index yet, stands alone with nothing linked.
  const index =
    context !== null && own !== undefined
      ? context.index
      : buildUpdateIndex(
          mentionCards(props.cards, props.line, props.more).map((mention) => ({
            messageId: props.messageId,
            at: props.createdAt,
            ...mention,
          })),
          { anchors: [], tasks: [] },
          threadRef?.threadId ?? null,
        );
  const groups = own ?? index.byMessage.get(props.messageId) ?? [];
  const rest =
    props.updatesOnly === true
      ? []
      : [...props.cards.entries()].filter(([, card]) => !foldsIntoGroup(card, index));
  return (
    <>
      {groups.length === 0 ? null : (
        <div className="mt-2 grid gap-2" data-update-cards="">
          {groups.map((entry) => (
            <div key={entry.group.key} className="grid min-w-0 gap-1">
              <GroupCard entry={entry} />
              <MoreWords entry={entry} />
            </div>
          ))}
        </div>
      )}
      {rest.length === 0 ? null : (
        <VznLeadCards
          cards={rest.map(([, card]) => card)}
          {...(props.more === undefined ? {} : { more: props.more })}
          indexes={rest.map(([position]) => position)}
          sourceId={props.messageId}
        />
      )}
    </>
  );
}

/** What this reply's cards about the group had no room for, so folding one never loses its words. */
function MoreWords({ entry }: { readonly entry: MessageGroup }) {
  const lines = entry.group.mentions.flatMap((mention) =>
    mention.messageId === entry.mention.messageId ? mention.more : [],
  );
  return lines.length === 0 ? null : (
    <ul className="grid gap-0.5 px-2.5 text-muted-foreground text-xs" data-lead-card-more="">
      {lines.map((line, at) => (
        // oxlint-disable-next-line react/no-array-index-key -- lines never move, and two may read alike
        <li key={at} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}

function GroupCard({ entry }: { readonly entry: MessageGroup }) {
  const { group, mention, live } = entry;
  if (!live) {
    return (
      <div className="min-w-0">
        <MentionRow group={group} mention={mention} />
        {group.kind === "pullRequest"
          ? group.mentions
              .filter(({ messageId }) => messageId === mention.messageId)
              .map((each) => <TapLines key={each.cardIndex} mention={each} />)
          : null}
      </div>
    );
  }
  switch (group.kind) {
    case "pullRequest":
      return <PullRequestCard group={group} mention={mention} />;
    case "task":
      return <TaskCard group={group} mention={mention} />;
    case "release":
      return mention.card.type === "release" ? (
        <div data-live-card={group.key} tabIndex={-1} className="[&>[data-lead-cards]]:mt-0">
          <VznLeadCards
            cards={[mention.card]}
            indexes={[mention.cardIndex]}
            sourceId={mention.messageId}
            release={{
              history: group.mentions.flatMap(({ card }) =>
                card.type === "release" ? [card] : [],
              ),
              at: mention.at,
            }}
          />
        </div>
      ) : null;
  }
}

const MENTION_ICON = {
  building: HammerIcon,
  reviewing: EyeIcon,
  fix: WrenchIcon,
  checks: ListChecksIcon,
  waiting: CircleAlertIcon,
  blocked: CircleAlertIcon,
  review: EyeIcon,
  release: PackageIcon,
  done: PullRequestGlyph.pullRequest,
  line: PullRequestGlyph.pullRequest,
} as const;

const mentionIconKey = (card: MentionCard) => (card.type === "update" ? card.kind : card.type);

/** Every count a review gives, in words, or null when it gives none. */
function useReviewCounts() {
  const gt = useGT();
  return ({ high, medium, low }: ReviewCard): string | null => {
    const counts = [
      ...(high === undefined ? [] : [gt("{count} high", { count: high })]),
      ...(medium === undefined ? [] : [gt("{count} medium", { count: medium })]),
      ...(low === undefined ? [] : [gt("{count} low", { count: low })]),
    ];
    return counts.length === 0 ? null : counts.join(" · ");
  };
}

const hasFindings = (card: ReviewCard) => (card.high ?? 0) > 0 || (card.medium ?? 0) > 0;

/** A review's verdict and counts. While anyone's findings stand, nobody's says "Looks good". */
function useReviewWords() {
  const gt = useGT();
  const reviewCounts = useReviewCounts();
  return (card: ReviewCard, findingsStand: boolean): string => {
    const counts = reviewCounts(card);
    if (card.verdict === "approve" && (findingsStand || hasFindings(card))) {
      return counts ?? gt("Reviewed", { $context: "an agent's review, with no verdict shown" });
    }
    const verdict = {
      none: gt("No clear verdict"),
      approve: gt("Looks good", { $context: "an agent's review verdict" }),
      changes: gt("Needs changes", { $context: "an agent's review verdict" }),
      blocked: gt("Blocked", { $context: "an agent's review verdict" }),
    }[card.verdict ?? "none"];
    return counts === null ? verdict : `${verdict} · ${counts}`;
  };
}

/** A mention in words. An agent's verdict always says it is only that. */
function useMentionText(group: UpdateGroup) {
  const gt = useGT();
  const agentName = useAgentName();
  const reviewWords = useReviewWords();
  const findingsStand = reviewsOf(group).some(hasFindings);
  return (card: MentionCard): string => {
    switch (card.type) {
      case "update":
        return card.text;
      case "done":
        return card.result;
      case "line":
        return gt('Agent said: "{text}"', { text: card.text });
      case "release":
        return `${card.version}: ${card.summary}`;
      case "review":
        return gt("{name}: {verdict}. Agent review, not a GitHub approval. {summary}", {
          name: agentName(card.reviewer),
          // The counts come first, so a cut line still shows them.
          verdict: reviewWords(card, findingsStand),
          summary: card.summary,
        });
    }
  };
}

/** Every reviewer's word, on a card whose pull request state is not known. */
function ReviewLines({ group }: { readonly group: UpdateGroup }) {
  const gt = useGT();
  const agentName = useAgentName();
  const reviewWords = useReviewWords();
  const reviews = reviewsOf(group);
  const findingsStand = reviews.some(hasFindings);
  if (reviews.length === 0) return null;
  return (
    <ul className="mt-2 grid gap-0.5 text-xs" data-review-lines="">
      {reviews.map((card) => (
        <li key={card.reviewer} className="break-words">
          {`${agentName(card.reviewer)}: ${reviewWords(card, findingsStand)}`}
        </li>
      ))}
      <li className="text-muted-foreground">{gt("Not a GitHub approval")}</li>
    </ul>
  );
}

/** Owner and repository always, and the host too unless it is GitHub. */
const shortName = (url: string): string => {
  const target = gitHubLinkTarget(url);
  if (target !== null) return `${target.repo} #${target.name}`;
  const match = /^https?:\/\/([^\s?#]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? url : `${match[1]} #${match[2]}`;
};

/** What was tapped on a card that now draws as one line, so a tap never goes unseen. */
function TapLines({
  mention,
  reviewShown,
}: {
  readonly mention: Mention;
  readonly reviewShown?: boolean;
}) {
  const gt = useGT();
  const merge = useCardTap(mention.messageId, mention.cardIndex);
  const review = useCardTap(mention.messageId, mention.cardIndex + CARD_REVIEW_OFFSET);
  return (
    <>
      <ChoiceLine
        label={
          review.chosen === null || reviewShown === true
            ? undefined
            : gt("Review", { $context: "verb, reviews a pull request" })
        }
        choice={review}
      />
      <ChoiceLine
        label={
          merge.chosen === null
            ? undefined
            : gt("Merge", { $context: "verb, merges a pull request" })
        }
        choice={merge}
      />
    </>
  );
}

/** An older mention: one line that leads to the live card. */
function MentionRow({
  group,
  mention,
}: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
}) {
  const gt = useGT();
  const context = useUpdateIndex();
  const text = useMentionText(group)(mention.card);
  const Icon = MENTION_ICON[mentionIconKey(mention.card)];
  return (
    <button
      type="button"
      data-update-mention={group.key}
      onClick={() => context?.showLiveCard(group.key)}
      className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-start text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {group.url === null ? null : (
        <span className="max-w-2/5 shrink-0 truncate font-medium tabular-nums">
          {shortName(group.url)}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" data-thread-find-text="true">
        {text}
      </span>
      <span className="shrink-0 underline underline-offset-2">
        {gt("Latest below", { $context: "the newest card about this is further down the chat" })}
      </span>
    </button>
  );
}

/** Where a delegated result names its pull request: one line to the live card, else to the link. */
export function PullRequestMention({ url }: { readonly url: string }) {
  const gt = useGT();
  const context = useUpdateIndex();
  const open = useOpenPullRequest(url);
  const key = pullRequestKey(url);
  const live = key !== null && context?.index.groups.has(key) === true;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (live && key !== null) {
          event.preventDefault();
          context.showLiveCard(key);
          return;
        }
        open(event);
      }}
      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
      data-pull-request-mention={url}
    >
      <PullRequestGlyph.pullRequest className="size-3.5" aria-hidden />
      {shortName(url)}
      {live ? <span>{gt("Show card")}</span> : null}
    </a>
  );
}

function useOpenPullRequest(url: string) {
  const { openPullRequest } = use(TimelineRowCtx);
  return (event: MouseEvent<HTMLElement>) => openPullRequest?.(event, url);
}

function OpenButton(props: { readonly url: string; readonly label?: string }) {
  const gt = useGT();
  const open = useOpenPullRequest(props.url);
  return (
    <Button
      size="xs"
      variant="outline"
      render={<a href={props.url} target="_blank" rel="noreferrer" onClick={open} />}
    >
      {props.label ?? gt("Open", { $context: "verb, opens a pull request" })}
    </Button>
  );
}

function CardHeader(props: {
  readonly icon: typeof HammerIcon;
  readonly iconClassName?: string;
  readonly title: string;
  readonly badge?: { readonly text: string } | null;
  readonly children?: React.ReactNode;
}) {
  const Icon = props.icon;
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon
        className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground", props.iconClassName)}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 break-words font-medium text-sm">{props.title}</p>
        {props.children ? (
          <p className="break-words text-muted-foreground text-xs">{props.children}</p>
        ) : null}
      </div>
      {props.badge ? (
        <Badge variant="outline" size="sm">
          {props.badge.text}
        </Badge>
      ) : null}
    </div>
  );
}

const reviewWeight = (card: ReviewCard) =>
  (card.high ?? 0) > 0
    ? 5
    : Math.max(
        { blocked: 4, changes: 3, none: 1, approve: 0 }[card.verdict ?? "none"],
        hasFindings(card) ? 2 : 0,
      );

const reviewsOf = (group: UpdateGroup): ReadonlyArray<ReviewCard> =>
  standingReviews(group.mentions.flatMap(({ card }) => (card.type === "review" ? [card] : [])));

/** The most serious of those: an approval replaces only its own reviewer's word. */
function standingReview(reviews: ReadonlyArray<ReviewCard>): ReviewCard | null {
  let standing: ReviewCard | null = null;
  for (const card of reviews) {
    if (standing === null || reviewWeight(card) >= reviewWeight(standing)) standing = card;
  }
  return standing;
}

function PullRequestCard({
  group,
  mention,
}: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
}) {
  const ctx = use(TimelineRowCtx);
  const context = useUpdateIndex();
  const anchorId = context?.index.anchors.get(group.key);
  const anchor = useQuietThreadShell(
    anchorId === undefined
      ? null
      : scopeThreadRef(ctx.activeThreadEnvironmentId, ThreadId.make(anchorId)),
  );
  const link =
    anchor === null
      ? null
      : (visibleThreadPullRequests(anchor.pullRequests ?? []).find(
          (candidate) => linkKey(candidate) === group.key,
        ) ?? null);
  const url = link?.url ?? group.url ?? "";
  if (link === null || anchor === null) {
    return <UnlinkedCard group={group} mention={mention} url={url} />;
  }
  if (link.snapshot === null) return <LoadingCard group={group} mention={mention} link={link} />;
  return (
    <LinkedCard
      group={group}
      mention={mention}
      link={link}
      anchorId={anchor.id}
      anchorTitle={anchor.title}
    />
  );
}

/** Only the link is known: no title, state or buttons that claim more. */
function UnlinkedCard(props: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
  readonly url: string;
}) {
  const gt = useGT();
  const text = useMentionText(props.group)(props.mention.card);
  const said = props.mention.card.type === "update" ? gt('Agent said: "{text}"', { text }) : text;
  return (
    <article
      className={LIVE_CARD}
      tabIndex={-1}
      data-live-card={props.group.key}
      data-live-state="unlinked"
      aria-label={shortName(props.url)}
    >
      <CardHeader icon={PullRequestGlyph.pullRequest} title={shortName(props.url)}>
        {gt("Not linked to this chat, so its state is not shown")}
      </CardHeader>
      <ReviewLines group={props.group} />
      <CardNext text={said}>
        <OpenButton url={props.url} label={gt("Open on GitHub")} />
      </CardNext>
      {props.group.mentions
        .filter((each) => each.messageId === props.mention.messageId)
        .map((each) => (
          <TapLines key={each.cardIndex} mention={each} />
        ))}
      <Updates group={props.group} />
    </article>
  );
}

const READ_WAIT_MS = 60_000;

function LoadingCard(props: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
  readonly link: ThreadPullRequestLink;
}) {
  const gt = useGT();
  const { link } = props;
  const readBy = Date.parse(link.linkedAt) + READ_WAIT_MS;
  const [late, setLate] = useState(() => !(Date.now() < readBy));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer gives up on the first read after a minute
  useEffect(() => {
    if (late) return;
    const timer = setTimeout(
      () => setLate(true),
      Math.min(READ_WAIT_MS, Math.max(0, readBy - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [late, readBy]);
  return (
    <article
      className={cn(LIVE_CARD, reviewsOf(props.group).some(hasFindings) && "border-warning/50")}
      tabIndex={-1}
      data-live-card={props.group.key}
      data-live-state={late ? "not-read" : "loading"}
      aria-busy={!late}
      aria-label={shortName(link.url)}
    >
      <CardHeader icon={PullRequestGlyph.pullRequest} title={shortName(link.url)}>
        {late ? gt("Not read yet") : gt("Loading pull request…")}
      </CardHeader>
      {late ? null : (
        <div className="mt-3 grid gap-2" aria-hidden>
          <span className="h-2 w-3/5 rounded bg-muted" />
          <span className="h-2 w-2/5 rounded bg-muted" />
          <span className="h-2 w-1/2 rounded bg-muted" />
        </div>
      )}
      <ReviewLines group={props.group} />
      <CardNext text={late ? gt("VZN has not read this pull request yet") : gt("First read")}>
        <OpenButton url={link.url} />
      </CardNext>
      {props.group.mentions
        .filter((each) => each.messageId === props.mention.messageId)
        .map((each) => (
          <TapLines key={each.cardIndex} mention={each} />
        ))}
      <Updates group={props.group} />
    </article>
  );
}

function LinkedCard(props: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
  readonly link: ThreadPullRequestLink;
  readonly anchorId: string;
  readonly anchorTitle: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const ctx = use(TimelineRowCtx);
  const { agents } = useVznAgents();
  const agentName = useAgentName();
  const checksText = useChecksText();
  const { mention } = props;
  const ask = useCardTap(mention.messageId, mention.cardIndex + CARD_REVIEW_OFFSET);
  const delegated = useReportsToLead() !== null;
  const { presentation } = useEnvironmentPresentation(ctx.activeThreadEnvironmentId);
  const { group, link } = props;
  const reviews = reviewsOf(group);
  const review = standingReview(reviews);
  const reviewCounts = useReviewCounts();
  const findings = reviews.flatMap((card) => {
    const counts = reviewCounts(card);
    return counts === null ? [] : [`${agentName(card.reviewer)}: ${counts}`];
  });
  const { snapshot } = link;
  const state = liveCardState({
    link,
    review,
    connected: presentation?.connection.phase === "connected",
    delegated,
  });

  // Confetti only for a merge seen while the card is on screen, never for an old one.
  const cardRef = useRef<HTMLElement>(null);
  const merged = state?.phase === "merged";
  const mergedAtMount = useRef(merged);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the confetti canvas, outside React, once when the PR merges
  useEffect(() => {
    if (merged && !mergedAtMount.current) {
      mergedAtMount.current = true;
      shipBurst(cardRef.current);
    }
  }, [merged]);

  const announce = announcement(state);
  const [last, setLast] = useState({ announce, spoken: null as string | null });
  if (last.announce !== announce) setLast({ announce, spoken: announce });

  if (snapshot === null || state === null) return null;
  const { label, toneClassName, Icon } = PULL_REQUEST_STATE_PRESENTATION[state.phase];
  const name = shortName(link.url);
  const builder =
    crewHandoffFor(props.anchorTitle, agents)?.agent.label ??
    (props.anchorId === ctx.threadRef?.threadId
      ? gt("This chat")
      : (/^\[([^\]]{1,40})\]/.exec(props.anchorTitle)?.[1] ?? props.anchorTitle.trim()));
  const reviewer = review === null ? "" : agentName(review.reviewer);
  // The server takes a Review tap only for words that name the pull request themselves.
  const namesPullRequest = "pr" in mention.card && mention.card.pr !== undefined;
  const reviewMessage = pullRequestAction("review", link.url);
  const final = state.phase === "merged" || state.phase === "closed";
  const spoken =
    last.spoken === "merged"
      ? gt("{name} merged", { name })
      : last.spoken === "failed"
        ? gt("{name}: a check failed", { name })
        : last.spoken === "ready"
          ? gt("{name}: checks passed and nothing blocks the merge", { name })
          : "";

  const steps: ReadonlyArray<CardStep> = [
    {
      id: "build",
      label: gt("Build", { $context: "a step of a pull request" }),
      status: state.status.build,
      running: false,
      detail: state.phase === "draft" ? m(PULL_REQUEST_STATE_PRESENTATION.draft.label) : builder,
    },
    {
      id: "review",
      label: gt("Review", { $context: "a step of a pull request" }),
      status: state.status.review,
      detail: reviewText(gt, state, reviewer, delegated),
      notes: [
        ...findings,
        ...(review !== null && isAgentReview(state) ? [gt("Not a GitHub approval")] : []),
      ],
    },
    {
      id: "checks",
      label: gt("Checks", { $context: "a step of a pull request" }),
      status: state.status.checks,
      detail: state.stale
        ? gt("{text}, at last read", { text: checksText(state.checks) })
        : checksText(state.checks),
      counts: state.stale ? null : checksCounts(state.checks),
    },
    {
      id: "merge",
      label: gt("Merge", { $context: "a step of a pull request" }),
      status: state.status.merge,
      running: false,
      detail: mergeText(gt, state, snapshot.baseBranch),
    },
  ];
  const currentStep =
    steps.find((step) => step.status === "bad") ??
    steps.find((step) => step.status === "warn") ??
    steps.find((step) => step.status === "now" || step.status === "todo");

  return (
    <article
      ref={cardRef}
      tabIndex={-1}
      className={cn(
        LIVE_CARD,
        state.tone === "caution" && "border-warning/50",
        state.tone === "bad" && "border-destructive/50",
      )}
      data-live-card={group.key}
      data-live-state={state.stale ? "stale" : state.phase}
      data-live-next={state.next ?? undefined}
      aria-label={`${name}: ${snapshot.title}`}
    >
      <span role="status" className="sr-only">
        {spoken}
      </span>
      <CardHeader
        icon={Icon}
        iconClassName={toneClassName}
        title={snapshot.title}
        badge={{ text: m(label) }}
      >
        {name} ·{" "}
        {state.stale ? (
          <span className="text-warning-foreground">{gt("Last known state. Reconnecting")}</span>
        ) : state.phase === "merged" ? (
          gt("Merged {time}", {
            time: timeText(snapshot.mergedAt ?? snapshot.syncedAt, ctx.timestampFormat),
          })
        ) : state.phase === "closed" ? (
          gt("Closed without merging")
        ) : (
          <>
            {gt("Updated", { $context: "followed by a relative time" })}{" "}
            <RelativeTime timestamp={snapshot.updatedAt ?? snapshot.syncedAt} />
          </>
        )}
      </CardHeader>
      {final ? (
        findings.map((line) => (
          <p key={line} className="mt-2 break-words text-muted-foreground text-xs">
            {line}
          </p>
        ))
      ) : (
        <>
          <CardSteps
            steps={steps.map((step) => (step === currentStep ? { ...step, current: true } : step))}
            muted={state.stale}
          />
          <CardNext text={nextText(gt, state, reviewer)}>
            <OpenButton url={link.url} />
            {state.canAskReview && ctx.onSendAppMessage !== undefined && namesPullRequest ? (
              <Button
                size="xs"
                variant={ask.chosen === null ? "outline" : "default"}
                disabled={ask.disabled}
                onClick={() =>
                  void ask.tap(
                    0,
                    cardTapText({ choice: reviewMessage, card: name, threadId: props.anchorId }),
                  )
                }
                title={gt("Sends: {message}", { message: reviewMessage })}
              >
                {gt("Review", { $context: "verb, reviews a pull request" })}
              </Button>
            ) : null}
          </CardNext>
        </>
      )}
      {group.mentions
        .filter((each) => each.messageId === mention.messageId)
        .map((each) => (
          <TapLines key={each.cardIndex} mention={each} reviewShown={each === mention} />
        ))}
      <ChoiceLine
        label={
          ask.chosen === null
            ? undefined
            : gt("Review", { $context: "verb, reviews a pull request" })
        }
        choice={ask}
      />
      <Updates group={group} head={state.head} {...(final ? { openUrl: link.url } : {})} />
    </article>
  );
}

function announcement(state: LiveCardState | null): "merged" | "failed" | "ready" | null {
  if (state === null || state.stale) return null;
  if (state.phase === "merged") return "merged";
  if (state.checks.kind === "failing" && state.phase !== "closed") return "failed";
  return state.merge === "ready" ? "ready" : null;
}

const timeText = (iso: string, format: Parameters<typeof formatShortTimestamp>[1]) =>
  formatShortTimestamp(iso, format);

const isAgentReview = (state: LiveCardState) =>
  state.review.kind !== "none" &&
  state.review.kind !== "github-approved" &&
  state.review.kind !== "github-changes";

type GT = ReturnType<typeof useGT>;

function reviewText(gt: GT, state: LiveCardState, name: string, delegated: boolean): string {
  switch (state.review.kind) {
    case "none":
      return delegated ? gt("Not reported here") : gt("Not reviewed");
    case "github-approved":
      return gt("Approved on GitHub");
    case "github-changes":
      return gt("Changes requested on GitHub");
    case "high":
      return gt("{name}: {count} high", { name, count: state.review.count });
    case "medium":
      return state.review.oldVersion
        ? gt("New version since review")
        : gt("{name}: {count} medium", { name, count: state.review.count });
    case "changes":
      return gt("{name} asked for changes", { name });
    case "blocked":
      return gt("{name}: blocked", { name });
    case "no-verdict":
      return gt("{name}: no clear verdict", { name });
    case "same-version":
      return gt("{name} says this version looks good", { name });
    case "old-version":
      return gt("New version since review");
    case "unknown-version":
      return name === ""
        ? gt("Version unknown", { $context: "the commit a review was for" })
        : gt("{name} says it looks good, version unknown", { name });
  }
}

function mergeText(gt: GT, state: LiveCardState, base: string): string {
  switch (state.merge) {
    case "merged":
      return gt("Merged", { $context: "pull request state" });
    case "closed":
      return gt("Closed", { $context: "pull request state" });
    case "unknown-now":
      return gt("Unknown now");
    case "blocked":
      return gt("Blocked", { $context: "a merge that can't happen yet" });
    case "conflicts":
      return gt("Conflicts with {branch}", { branch: base });
    case "rebase":
      return gt("Needs a rebase");
    case "draft":
      return gt("Draft", { $context: "pull request state" });
    case "unknown":
      return gt("Unknown", { $context: "whether a pull request can merge" });
    case "not-yet":
      return gt("Not yet", { $context: "a step that has not started" });
    case "needs-review":
      return gt("Needs a review");
    case "findings":
      return gt("Findings to fix");
    case "ready":
      return gt("Open to merge");
    case "lead-decides":
      return gt("Lead decides");
  }
}

function nextText(gt: GT, state: LiveCardState, reviewer: string): string {
  switch (state.next) {
    case null:
      return "";
    case "reconnect":
      return gt("Reconnect to see the current state");
    case "fix-review":
      return state.review.kind === "github-changes"
        ? gt("Next: make the changes requested on GitHub")
        : gt("Next: fix what {name} found", { name: reviewer });
    case "fix-checks":
      return state.checks.kind === "failing" && state.checks.failedName !== null
        ? gt("Next: fix {name}", { name: state.checks.failedName })
        : gt("Next: fix the failed check");
    case "approve-run":
      return gt("Waiting for your approval on GitHub");
    case "conflicts":
      return gt("Next: resolve conflicts. That makes a new version to review.");
    case "rebase":
      return gt("Next: rebase. That makes a new version to review.");
    case "finish-draft":
      return gt("Next: finish the draft");
    case "lead":
      return gt("Next: the lead handles review and merge");
    case "review":
      return gt("Next: review, or open it to merge");
    case "review-again":
      return gt("Next: review the new version");
    case "confirm-version":
      return gt("Next: confirm which version was reviewed");
    case "checks-running": {
      const counts = checksCounts(state.checks);
      return counts === null
        ? gt("Next: checks to finish")
        : gt("Next: {count, plural, one {# check} other {# checks}} to finish", {
            count: counts.running,
          });
    }
    case "checks-unknown":
      return gt("Next: waiting for checks to report");
    case "merge-unknown":
      return gt("Next: GitHub has not said yet whether it can merge");
    case "ready-reviewed":
      return gt("Next: open it to merge. {name} says this version was reviewed.", {
        name: reviewer,
      });
    case "ready":
      return gt("Next: open it to merge");
  }
}

export const LANE_LABEL = {
  working: msg("Working", { $context: "thread state" }),
  waiting: msg("Waiting for you", { $context: "thread state" }),
  review: msg("In review", { $context: "thread state" }),
  finished: msg("Finished", { $context: "thread state" }),
} as const;

/**
 * Work with no pull request. Only a thread with its own worktree gets the pull request steps: that
 * is where a change is built. Reports, reviews and other work show just their state and words.
 */
function TaskCard({ group, mention }: { readonly group: UpdateGroup; readonly mention: Mention }) {
  const gt = useGT();
  const m = useMessages();
  const { threadRef } = use(TimelineRowCtx);
  const open = useOpenThread();
  const agentName = useAgentName();
  const child = useProjectThread(
    group.threadId === null ? undefined : ThreadId.make(group.threadId),
  );
  const own = useQuietThreadShell(group.threadId === null ? threadRef : null);
  const shell = child ?? own;
  const { card } = mention;
  if (card.type !== "update") return null;
  const lane = shell === null ? null : threadLane(shell);
  const who = card.agent === undefined ? gt("This chat") : agentName(card.agent);
  const willHavePullRequest =
    card.kind !== "reviewing" &&
    shell != null &&
    shell.worktreePath !== null &&
    visibleThreadPullRequests(shell.pullRequests ?? []).length === 0;
  const build = {
    working: "now",
    waiting: "warn",
    review: "done",
    finished: "done",
    unknown: "todo",
  }[lane ?? "unknown"] as CardStep["status"];
  const notYet = gt("Not yet", { $context: "a step that has not started" });
  return (
    <article
      className={LIVE_CARD}
      tabIndex={-1}
      data-live-card={group.key}
      data-live-state="task"
      aria-label={card.task ?? card.text}
    >
      <CardHeader
        icon={MENTION_ICON[card.kind]}
        title={card.task ?? (child?.title.trim() || card.text)}
        badge={lane === null ? null : { text: m(LANE_LABEL[lane]) }}
      >
        {[
          ...(group.threadId !== null && card.agent === undefined ? [] : [who]),
          ...(willHavePullRequest ? [gt("No pull request yet")] : []),
        ].join(" · ")}
      </CardHeader>
      {willHavePullRequest ? (
        <CardSteps
          steps={[
            {
              id: "build",
              label: gt("Build", { $context: "a step of a pull request" }),
              status: build,
              detail: lane === null ? card.text : m(LANE_LABEL[lane]),
              current: true,
            },
            {
              id: "review",
              label: gt("Review", { $context: "a step of a pull request" }),
              status: "todo",
              detail: notYet,
            },
            {
              id: "checks",
              label: gt("Checks", { $context: "a step of a pull request" }),
              status: "todo",
              detail: notYet,
            },
            {
              id: "merge",
              label: gt("Merge", { $context: "a step of a pull request" }),
              status: "todo",
              detail: notYet,
            },
          ]}
        />
      ) : null}
      <CardNext text={gt('Agent said: "{text}"', { text: card.text })}>
        {child === null ? null : (
          <Button size="xs" variant="outline" onClick={() => open(child.id)}>
            {gt("Open thread")}
          </Button>
        )}
      </CardNext>
      <Updates group={group} />
    </article>
  );
}

/** Every update of this pull request or task in the chat, folded, and the full commit id. */
function Updates(props: {
  readonly group: UpdateGroup;
  readonly head?: string | null;
  readonly openUrl?: string;
}) {
  const gt = useGT();
  const { timestampFormat, findActive } = use(TimelineRowCtx);
  const [open, setOpen] = useState(false);
  const { mentions } = props.group;
  // Find reads the DOM, so the rows stay mounted but hidden while find is open.
  const mounted = open || findActive;
  return (
    <>
      <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
        <button
          type="button"
          aria-expanded={open}
          data-scroll-anchor-ignore
          onClick={() => setOpen(!open)}
          className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {gt("{count, plural, one {# update} other {# updates}}", { count: mentions.length })}
          <ChevronDownIcon
            className={cn(
              "size-3.5 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
        {props.openUrl === undefined ? null : <OpenButton url={props.openUrl} />}
        {props.head == null ? null : (
          <span className="opacity-0 focus-within:opacity-100 group-hover/live:opacity-100 group-focus-within/live:opacity-100 pointer-coarse:opacity-100">
            <PullRequestCopyableCode
              value={props.head}
              target={{
                target: "commit id",
                unavailableMessage: gt("Clipboard API is unavailable while copying commit id."),
                failureMessage: gt("Failed to copy commit id to the clipboard."),
              }}
              copyLabel={gt("Copy full id")}
              copiedLabel={gt("Copied full id")}
              className="max-w-20"
            />
          </span>
        )}
      </div>
      {mounted ? (
        <ul hidden={!open} className="mt-1 grid gap-1.5" data-thread-find-text="true">
          {mentions.map((mention, index) => (
            <UpdateRow
              // oxlint-disable-next-line react/no-array-index-key -- rows only append
              key={index}
              group={props.group}
              mention={mention}
              time={formatShortTimestamp(mention.at, timestampFormat)}
            />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function UpdateRow({
  group,
  mention,
  time,
}: {
  readonly group: UpdateGroup;
  readonly mention: Mention;
  readonly time: string;
}) {
  const { agents } = useVznAgents();
  const text = useMentionText(group)(mention.card);
  const { card } = mention;
  const who =
    card.type === "review" ? card.reviewer : card.type === "update" ? card.agent : undefined;
  const crew = who === undefined ? null : crewHandoffFor(`[${who}] ${text}`, agents);
  const Icon = MENTION_ICON[mentionIconKey(card)];
  return (
    <li className="flex min-w-0 items-start gap-2 text-xs">
      {crew ? (
        <AgentFace agent={crew.agent} size={16} />
      ) : (
        <Icon className="m-px size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="min-w-0 flex-1 break-words">{text}</span>
      <time dateTime={mention.at} className="shrink-0 text-muted-foreground tabular-nums">
        {time}
      </time>
    </li>
  );
}
