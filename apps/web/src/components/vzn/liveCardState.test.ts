import { describe, expect, it } from "vite-plus/test";

import { liveCardState, standingReviews } from "./liveCardState";
import { HEAD, linkFixture } from "./updateCards.test-fixtures";

const read = (
  link: ReturnType<typeof linkFixture>,
  review: Parameters<typeof liveCardState>[0]["review"] = null,
  more: { readonly connected?: boolean; readonly delegated?: boolean } = {},
) => {
  const state = liveCardState({ link, review, connected: true, delegated: false, ...more });
  if (state === null) throw new Error("no state");
  return state;
};
const approve = { verdict: "approve", head: HEAD.slice(0, 10) } as const;
const counts = { headSha: HEAD, passed: 11, failed: 0, running: 3, total: 14 };

describe("what an agent writes can't improve the card", () => {
  it("never turns a review green, whatever commit it names", () => {
    for (const head of [undefined, HEAD, HEAD.slice(0, 7), "ffffffff"]) {
      const state = read(linkFixture(), { verdict: "approve", ...(head && { head }) });
      expect(state.status.review).not.toBe("done");
    }
    expect(read(linkFixture({ reviewDecision: "approved" })).status.review).toBe("done");
  });

  it("leaves Merge as it was without the review", () => {
    for (const snapshot of [
      {},
      { reviewDecision: "review-required" },
      { mergeability: "unknown" },
      { checksState: "failing" },
      { checksState: null },
      { isDraft: true },
      { mergeability: "conflicting" },
    ] as const) {
      const link = linkFixture(snapshot);
      const without = read(link);
      const withClaim = read(link, approve);
      expect(withClaim.merge).toBe(without.merge);
      expect(withClaim.checks).toEqual(without.checks);
      expect(withClaim.head).toBe(HEAD);
    }
    expect(read(linkFixture({ reviewDecision: "review-required" }), approve).merge).toBe(
      "needs-review",
    );
  });

  it("does not let an approval hide a request for changes on GitHub", () => {
    const state = read(linkFixture({ reviewDecision: "changes-requested" }), approve);
    expect(state.review.kind).toBe("github-changes");
    expect(state.merge).toBe("blocked");
  });

  it("does not trust a commit it can't compare", () => {
    expect(read(linkFixture({ headSha: undefined }), approve).review.kind).toBe("unknown-version");
    expect(read(linkFixture(), { verdict: "approve", head: "abc" }).review.kind).toBe(
      "unknown-version",
    );
    expect(read(linkFixture(), { verdict: "approve", head: "bbbbbbb" })).toMatchObject({
      review: { kind: "old-version" },
      merge: "needs-review",
      next: "review-again",
      tone: "caution",
    });
  });

  it("still turns red on a serious finding, even after an approval", () => {
    const state = read(linkFixture({ reviewDecision: "approved" }), {
      verdict: "approve",
      high: 2,
      head: HEAD,
    });
    expect(state).toMatchObject({ review: { kind: "high", count: 2 }, merge: "blocked" });
    expect(state.canAskReview).toBe(false);
  });
});

describe("checks", () => {
  it("counts only checks read on the current commit", () => {
    const now = read(linkFixture({ checksState: "pending" }, { checkCounts: counts }));
    expect(now.checks).toEqual({ kind: "running", counts });
    expect(now.next).toBe("checks-running");
    const moved = read(
      linkFixture(
        { checksState: "pending" },
        { checkCounts: { ...counts, headSha: "b".repeat(40) } },
      ),
    );
    expect(moved.checks).toEqual({ kind: "running", counts: null });
  });

  it("drops counts that contradict the overall state", () => {
    expect(read(linkFixture({}, { checkCounts: counts })).checks).toEqual({
      kind: "passing",
      counts: null,
    });
  });

  it("names a failed check only on the current commit", () => {
    const failing = { checksState: "failing" } as const;
    expect(read(linkFixture(failing, { failedChecks: ["web_tests"] }))).toMatchObject({
      checks: { kind: "failing", failedName: "web_tests" },
      next: "fix-checks",
      tone: "bad",
    });
    expect(
      read(linkFixture(failing, { headSha: "b".repeat(40), failedChecks: ["web_tests"] })).checks,
    ).toMatchObject({ failedName: null });
  });

  it("works without the new fields an older server lacks", () => {
    const state = read(linkFixture({ headSha: undefined, checksState: undefined }));
    expect(state).toMatchObject({ head: null, checks: { kind: "unknown" }, merge: "unknown" });
    expect(read(linkFixture({ headSha: undefined }, {})).head).toBe(HEAD);
  });
});

describe("the card's state", () => {
  it("has none before the first read", () => {
    expect(
      liveCardState({ link: linkFixture(null), review: null, connected: true, delegated: false }),
    ).toBeNull();
  });

  it("shows nothing as current while disconnected", () => {
    expect(read(linkFixture(), null, { connected: false })).toMatchObject({
      stale: true,
      status: { checks: "todo" },
      merge: "unknown-now",
      next: "reconnect",
      canAskReview: false,
    });
    expect(read(linkFixture({ state: "merged" }), null, { connected: false }).stale).toBe(false);
  });

  it("leaves review and merge to the lead in a delegated chat", () => {
    expect(read(linkFixture(), null, { delegated: true })).toMatchObject({
      merge: "lead-decides",
      next: "lead",
      canAskReview: false,
    });
  });

  it("finishes a draft before asking for its review", () => {
    expect(read(linkFixture({ isDraft: true })).next).toBe("finish-draft");
  });

  it("ends with the pull request", () => {
    expect(read(linkFixture({ state: "merged" }))).toMatchObject({
      phase: "merged",
      next: null,
      canAskReview: false,
    });
    expect(read(linkFixture({ state: "closed" }))).toMatchObject({ phase: "closed", next: null });
  });
});

describe("two reads that name different commits", () => {
  const other = "b".repeat(40);
  const apart = (snapshot = {}) => linkFixture(snapshot, { headSha: other });

  it("is never ready, reviewed or passing, whichever commit is newer", () => {
    for (const link of [apart(), apart({ reviewDecision: "approved" })]) {
      for (const review of [null, approve, { verdict: "approve", head: other } as const]) {
        const state = read(link, review);
        expect(state.head).toBeNull();
        expect(state.merge).not.toBe("ready");
        expect(["ready", "ready-reviewed"]).not.toContain(state.next);
        expect(state.review.kind).toBe("unknown-version");
        expect(state.status.review).not.toBe("done");
        expect(state.checks.kind).toBe("unknown");
      }
    }
  });

  it("still shows a failure and a blocking review", () => {
    expect(read(apart({ checksState: "failing" })).checks.kind).toBe("failing");
    expect(read(apart(), { verdict: "blocked" }).review.kind).toBe("blocked");
  });
});

it("asks for a review again when one gave no clear verdict", () => {
  const state = read(linkFixture(), { verdict: undefined, head: HEAD });
  expect(state).toMatchObject({
    review: { kind: "no-verdict" },
    merge: "needs-review",
    next: "review",
    canAskReview: true,
  });
  expect(state.status.review).toBe("warn");
});

describe("a review with medium findings", () => {
  const found = { ...approve, high: 0, medium: 3 } as const;

  it("is never ready, even when GitHub approved the pull request", () => {
    for (const reviewDecision of [null, "approved", "review-required"] as const) {
      const state = read(linkFixture({ reviewDecision }), found);
      expect(state).toMatchObject({
        review: { kind: "medium", count: 3 },
        merge: "findings",
        next: "fix-review",
        tone: "caution",
      });
      expect(state.status.review).toBe("warn");
    }
  });

  it("asks for a new review once the pull request moved on", () => {
    const state = read(linkFixture(), { ...found, head: "bbbbbbb1" });
    expect(state).toMatchObject({
      review: { kind: "medium" },
      merge: "findings",
      next: "review-again",
      canAskReview: true,
    });
  });

  it("does not hide anything more serious", () => {
    expect(read(linkFixture(), { ...found, high: 1 }).review.kind).toBe("high");
    expect(read(linkFixture(), { ...found, verdict: "blocked" }).review.kind).toBe("blocked");
    expect(read(linkFixture({ checksState: "failing" }), found).merge).toBe("blocked");
    expect(read(linkFixture({ reviewDecision: "changes-requested" }), found).review.kind).toBe(
      "github-changes",
    );
  });

  it("leaves low findings ready", () => {
    expect(read(linkFixture(), { ...approve, high: 0, medium: 0 }).merge).toBe("ready");
  });
});

describe("standingReviews", () => {
  const card = (more: object) => ({
    type: "review" as const,
    reviewer: "Thanos",
    verdict: "approve" as const,
    summary: "Read it.",
    ...more,
  });
  const one = "aaaaaaa1";
  const two = "bbbbbbb2";
  it.each([
    ["no counts, same commit", [{ medium: 3, head: one }, { head: one }], 3],
    ["no counts, longer id of the commit", [{ medium: 3, head: one }, { head: `${one}99` }], 3],
    ["no counts, no commit", [{ medium: 3, head: one }, {}], 3],
    ["no counts, earlier without a commit", [{ medium: 3 }, { head: one }], 3],
    [
      "other counts only",
      [
        { medium: 3, head: one },
        { low: 0, head: one },
      ],
      3,
    ],
    ["said twice without counts", [{ medium: 3, head: one }, {}, { head: one }], 3],
    [
      "zero given",
      [
        { medium: 3, head: one },
        { medium: 0, head: one },
      ],
      0,
    ],
    ["zero given, no commit", [{ medium: 3, head: one }, { medium: 0 }], 0],
    ["another commit", [{ medium: 3, head: one }, { head: two }], undefined],
    ["back to the first commit", [{ medium: 3, head: one }, { head: two }, { head: one }], 3],
    [
      "cleared by number, then another commit",
      [{ medium: 3 }, { medium: 0, head: one }, { head: two }],
      undefined,
    ],
  ])("%s", (_name, given, medium) => {
    const reviews = standingReviews(given.map(card));
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.medium).toBe(medium);
  });

  it("never lets one reviewer clear another's findings", () => {
    const reviews = standingReviews([
      card({ medium: 3, head: one }),
      card({ reviewer: "Walter", medium: 0, head: one }),
    ]);
    expect(reviews.map((review) => review.medium)).toEqual([3, 0]);
  });
});
