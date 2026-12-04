import type { ThreadPullRequestLink } from "@t3tools/contracts";
import type { ReviewCard } from "@t3tools/shared/leadCards";

/**
 * What the live pull request card shows. Checks, the current commit, conflicts and the pull
 * request's state come only from the thread's saved link, which the server reads from GitHub. An
 * agent's review card can only make the card more careful: it is shown as the agent's word, never
 * as done or green, and no button depends on it.
 */

/** `said` is an agent's word: shown without any result color. */
export type StepStatus = "todo" | "now" | "done" | "warn" | "bad" | "said";

export interface CheckCounts {
  readonly passed: number;
  readonly failed: number;
  readonly running: number;
  readonly total: number;
}

export type ReviewState =
  | { readonly kind: "none" }
  | { readonly kind: "github-approved" }
  | { readonly kind: "github-changes" }
  | { readonly kind: "high"; readonly count: number }
  | { readonly kind: "medium"; readonly count: number; readonly oldVersion: boolean }
  | { readonly kind: "changes" }
  | { readonly kind: "blocked" }
  | { readonly kind: "no-verdict" }
  | { readonly kind: "same-version" }
  | { readonly kind: "old-version" }
  | { readonly kind: "unknown-version" };

export type ChecksState =
  | { readonly kind: "unknown" }
  | { readonly kind: "passing" | "running"; readonly counts: CheckCounts | null }
  | {
      readonly kind: "failing";
      readonly counts: CheckCounts | null;
      readonly failedName: string | null;
    };

export type MergeState =
  | "merged"
  | "closed"
  | "unknown-now"
  | "blocked"
  | "conflicts"
  | "rebase"
  | "draft"
  | "unknown"
  | "not-yet"
  | "needs-review"
  | "findings"
  | "ready"
  | "lead-decides";

export type NextStep =
  | "reconnect"
  | "fix-review"
  | "fix-checks"
  | "approve-run"
  | "conflicts"
  | "rebase"
  | "finish-draft"
  | "lead"
  | "review"
  | "review-again"
  | "confirm-version"
  | "checks-running"
  | "checks-unknown"
  | "merge-unknown"
  | "ready-reviewed"
  | "ready";

export interface LiveCardState {
  readonly phase: "open" | "draft" | "merged" | "closed";
  readonly stale: boolean;
  readonly head: string | null;
  readonly review: ReviewState;
  readonly checks: ChecksState;
  readonly merge: MergeState;
  readonly status: {
    readonly build: StepStatus;
    readonly review: StepStatus;
    readonly checks: StepStatus;
    readonly merge: StepStatus;
  };
  /** Null once merged or closed. */
  readonly next: NextStep | null;
  readonly tone: "none" | "caution" | "bad";
  /** Asking for a review makes sense; the button only sends a message. */
  readonly canAskReview: boolean;
}

type ReviewClaim = Pick<ReviewCard, "verdict" | "high" | "medium" | "head">;

const MIN_HEAD = 7;

/** Both name a commit, and not the same one. Too short to tell counts as the same. */
function otherCommit(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined || a.length < MIN_HEAD || b.length < MIN_HEAD)
    return false;
  const [one, two] = [a.toLowerCase(), b.toLowerCase()];
  return !one.startsWith(two) && !two.startsWith(one);
}

const COUNTS = ["high", "medium", "low"] as const;

/**
 * Each reviewer's newest review, oldest first. A count it leaves out is the one the reviewer last
 * gave for that commit: only a given number, or a review of another commit, replaces a finding.
 */
export function standingReviews(cards: ReadonlyArray<ReviewCard>): ReadonlyArray<ReviewCard> {
  const byReviewer = new Map<string, ReviewCard[]>();
  for (const card of cards) {
    const reviewer = card.reviewer.trim().toLowerCase();
    const earlier = byReviewer.get(reviewer) ?? [];
    byReviewer.delete(reviewer);
    byReviewer.set(reviewer, [...earlier, card]);
  }
  return [...byReviewer.values()].flatMap((own) => {
    const newest = own.at(-1);
    if (newest === undefined) return [];
    // A review that names no commit is about the last one its reviewer named.
    const head = own.findLast((card) => card.head !== undefined)?.head;
    const counts: Partial<Record<(typeof COUNTS)[number], number>> = {};
    for (const key of COUNTS) {
      let answeredElsewhere = false;
      for (const card of own.toReversed()) {
        const value = card[key];
        if (value === undefined) continue;
        if (otherCommit(card.head, head)) answeredElsewhere = true;
        else if (card.head !== undefined || !answeredElsewhere) {
          counts[key] = value;
          break;
        }
      }
    }
    return [{ ...newest, ...counts }];
  });
}

const sameCommit = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The snapshot and the watch read different commits, and nothing says which is newer. */
function headsDiffer(link: ThreadPullRequestLink): boolean {
  const saved = link.snapshot?.headSha;
  const watched = link.watch?.headSha;
  return saved != null && watched != null && !sameCommit(saved, watched);
}

/** The commit GitHub last reported as the head, or null when no read names one for certain. */
function currentHead(link: ThreadPullRequestLink): string | null {
  return headsDiffer(link) ? null : (link.snapshot?.headSha ?? link.watch?.headSha ?? null);
}

function reviewState(
  link: ThreadPullRequestLink,
  claim: ReviewClaim | null,
  head: string | null,
): ReviewState {
  const decision = link.snapshot?.reviewDecision ?? null;
  if (claim !== null && (claim.high ?? 0) > 0) return { kind: "high", count: claim.high ?? 0 };
  if (decision === "changes-requested") return { kind: "github-changes" };
  if (claim?.verdict === "blocked") return { kind: "blocked" };
  if (claim?.verdict === "changes") return { kind: "changes" };
  if (claim !== null && (claim.medium ?? 0) > 0) {
    const oldVersion =
      head !== null &&
      claim.head !== undefined &&
      claim.head.length >= 7 &&
      !head.toLowerCase().startsWith(claim.head);
    return { kind: "medium", count: claim.medium ?? 0, oldVersion };
  }
  if (claim !== null && claim.verdict === undefined) return { kind: "no-verdict" };
  if (headsDiffer(link)) {
    return { kind: "unknown-version" };
  }
  if (decision === "approved") return { kind: "github-approved" };
  if (claim === null) return { kind: "none" };
  if (head === null || claim.head === undefined || claim.head.length < 7) {
    return { kind: "unknown-version" };
  }
  return head.toLowerCase().startsWith(claim.head)
    ? { kind: "same-version" }
    : { kind: "old-version" };
}

function checksState(link: ThreadPullRequestLink, head: string | null): ChecksState {
  const state = link.snapshot?.checksState ?? null;
  if (state === null) return { kind: "unknown" };
  // A pass may belong to the older of the two commits.
  if (state === "passing" && headsDiffer(link)) return { kind: "unknown" };
  const { watch } = link;
  const sameHead = (sha: string | null | undefined) =>
    head !== null && sha != null && sameCommit(sha, head);
  const counted = watch?.checkCounts;
  // Counts are only drawn for the commit they were read on, and never against the overall state.
  const counts =
    counted !== undefined && counted.total > 0 && sameHead(counted.headSha) ? counted : null;
  if (state === "failing") {
    const failedName = sameHead(watch?.headSha) ? (watch?.failedChecks[0] ?? null) : null;
    return {
      kind: "failing",
      counts: counts !== null && counts.failed > 0 ? counts : null,
      failedName,
    };
  }
  if (state === "passing") {
    return { kind: "passing", counts: counts?.passed === counts?.total ? counts : null };
  }
  return { kind: "running", counts: counts !== null && counts.failed === 0 ? counts : null };
}

const REVIEW_STATUS: Record<ReviewState["kind"], StepStatus> = {
  none: "todo",
  "github-approved": "done",
  "github-changes": "bad",
  high: "bad",
  medium: "warn",
  changes: "warn",
  blocked: "bad",
  // An agent's word never counts as done.
  "same-version": "said",
  "no-verdict": "warn",
  "old-version": "warn",
  "unknown-version": "warn",
};

const CHECKS_STATUS: Record<ChecksState["kind"], StepStatus> = {
  unknown: "todo",
  passing: "done",
  running: "now",
  failing: "bad",
};

/** Null while the link has no snapshot: nothing about the pull request is known yet. */
export function liveCardState(input: {
  readonly link: ThreadPullRequestLink;
  /** The newest review card for this pull request in this chat. */
  readonly review: ReviewClaim | null;
  readonly connected: boolean;
  /** A delegated chat: its lead handles review and merge. */
  readonly delegated: boolean;
}): LiveCardState | null {
  const { link, delegated } = input;
  const { snapshot } = link;
  if (snapshot === null) return null;
  const head = currentHead(link);
  const review = reviewState(link, input.review, head);
  const checks = checksState(link, head);
  const final = snapshot.state !== "open";
  const phase = snapshot.state === "open" ? (snapshot.isDraft ? "draft" : "open") : snapshot.state;
  const stale = !input.connected && !final;
  const reviewBad = REVIEW_STATUS[review.kind] === "bad" || review.kind === "changes";
  const awaitsApproval =
    (link.watch?.awaitingApproval?.length ?? 0) > 0 &&
    link.watch?.headSha != null &&
    head !== null &&
    sameCommit(link.watch.headSha, head);
  const conflicts = snapshot.mergeability === "conflicting";
  const rebase = snapshot.rebaseRequired === true;
  const staleReview =
    review.kind === "old-version" ||
    review.kind === "unknown-version" ||
    review.kind === "no-verdict";
  // GitHub's own rule. An agent's review can't lift it, and none is needed to open the merge.
  const reviewRequired = snapshot.reviewDecision === "review-required";

  let merge: MergeState;
  if (snapshot.state !== "open") merge = snapshot.state;
  else if (stale) merge = "unknown-now";
  else if (conflicts) merge = "conflicts";
  else if (rebase) merge = "rebase";
  else if (delegated) merge = "lead-decides";
  else if (reviewBad || checks.kind === "failing") merge = "blocked";
  else if (phase === "draft") merge = "draft";
  else if (checks.kind === "running") merge = "not-yet";
  else if (checks.kind === "unknown" || snapshot.mergeability !== "mergeable") merge = "unknown";
  else if (review.kind === "medium") merge = "findings";
  else if (reviewRequired || staleReview) merge = "needs-review";
  else merge = "ready";

  let next: NextStep | null;
  if (final) next = null;
  else if (stale) next = "reconnect";
  else if (reviewBad) next = "fix-review";
  else if (awaitsApproval) next = "approve-run";
  else if (checks.kind === "failing") next = "fix-checks";
  else if (conflicts) next = "conflicts";
  else if (rebase) next = "rebase";
  else if (phase === "draft") next = "finish-draft";
  else if (delegated) next = "lead";
  else if (review.kind === "medium") next = review.oldVersion ? "review-again" : "fix-review";
  else if (review.kind === "old-version") next = "review-again";
  else if (review.kind === "unknown-version") next = "confirm-version";
  else if (checks.kind === "running") next = "checks-running";
  else if (checks.kind === "unknown") next = "checks-unknown";
  else if (review.kind === "none" || review.kind === "no-verdict" || reviewRequired)
    next = "review";
  else if (snapshot.mergeability !== "mergeable") next = "merge-unknown";
  else next = review.kind === "same-version" ? "ready-reviewed" : "ready";

  const status = {
    build: phase === "draft" ? ("now" as const) : ("done" as const),
    review: REVIEW_STATUS[review.kind],
    // Last known facts stay, but a disconnected card never shows them as current.
    checks: stale ? ("todo" as const) : CHECKS_STATUS[checks.kind],
    merge:
      merge === "conflicts" || merge === "rebase"
        ? ("warn" as const)
        : merge === "ready"
          ? ("now" as const)
          : merge === "merged"
            ? ("done" as const)
            : ("todo" as const),
  };
  const bad = status.review === "bad" || status.checks === "bad";
  const caution = stale || Object.values(status).includes("warn") || next === "approve-run";
  return {
    phase,
    stale,
    head,
    review,
    checks,
    merge,
    status,
    next,
    tone: final ? "none" : stale ? "caution" : bad ? "bad" : caution ? "caution" : "none",
    canAskReview:
      !final &&
      !stale &&
      !delegated &&
      phase === "open" &&
      !reviewBad &&
      (review.kind === "none" || staleReview || (review.kind === "medium" && review.oldVersion)),
  };
}
