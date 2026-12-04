import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { LeadCard } from "@t3tools/shared/leadCards";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { UpdateIndexCtx } from "./UpdateIndexContext";
import { HEAD, linkFixture, PR_KEY, PR_URL } from "./updateCards.test-fixtures";
import { buildUpdateIndex, mentionCards, type LineMention, type Mention } from "./updateIndex";
import { PullRequestMention, VznReplyCards } from "./VznUpdateCards";

const world = vi.hoisted(() => ({
  link: null as unknown,
  shell: {} as object,
  phase: "connected",
  lead: null as unknown,
  bursts: 0,
}));

vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useQuietThreadShell: (ref: unknown) =>
    ref === null
      ? null
      : { id: "child", title: "[Bob] Filters", pullRequests: [world.link], ...world.shell },
}));
vi.mock("../../state/presentation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/presentation")>()),
  useEnvironmentPresentation: () => ({ presentation: { connection: { phase: world.phase } } }),
}));
vi.mock("./VznReplyThread", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./VznReplyThread")>()),
  useReportsToLead: () => world.lead,
}));
vi.mock("./ShipMoment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ShipMoment")>()),
  shipBurst: () => {
    world.bursts += 1;
  },
}));

const update = (text: string, more: object = {}): LeadCard => ({
  type: "update",
  kind: "fix",
  text,
  agent: "Bob",
  pr: PR_URL,
  ...more,
});
const review = (more: object = {}): LeadCard => ({
  type: "review",
  reviewer: "Thanos",
  verdict: "approve",
  summary: "Read every file.",
  pr: PR_URL,
  head: HEAD.slice(0, 10),
  ...more,
});

interface Reply {
  readonly id: string;
  readonly cards: ReadonlyArray<LeadCard>;
  readonly line?: LineMention;
  readonly more?: ReadonlyArray<ReadonlyArray<string>>;
}

const onSendAppMessage = vi.fn(async (_message: string) => undefined);
const openPullRequest = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
const showLiveCard = vi.fn();

function Chat(props: {
  readonly replies: ReadonlyArray<Reply>;
  readonly linked?: boolean;
  readonly width?: number;
  readonly children?: ReactNode;
}) {
  const ctx = {
    threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
    activeThreadEnvironmentId: EnvironmentId.make("env"),
    timestampFormat: "24-hour",
    onSendAppMessage,
    openPullRequest,
    findActive: false,
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
  const mentions: Mention[] = props.replies.flatMap((reply, index) =>
    mentionCards(reply.cards, reply.line ?? null, reply.more).map((mention) => ({
      messageId: reply.id,
      at: `2026-12-01T10:0${index}:00.000Z`,
      ...mention,
    })),
  );
  const index = buildUpdateIndex(
    mentions,
    { anchors: props.linked === false ? [] : [[PR_KEY, "child"]], tasks: [] },
    "lead",
  );
  return (
    <TimelineRowCtx.Provider value={ctx}>
      <UpdateIndexCtx value={{ index, showLiveCard }}>
        <div
          className="grid gap-4 bg-background p-4 text-foreground"
          style={{ width: props.width ?? 640 }}
          data-testid="chat"
        >
          {props.replies.map((reply) => (
            <div key={reply.id} data-reply={reply.id}>
              <VznReplyCards
                messageId={reply.id}
                createdAt="2026-12-01T10:00:00.000Z"
                cards={reply.cards}
                line={reply.line ?? null}
                {...(reply.more === undefined ? {} : { more: reply.more })}
              />
            </div>
          ))}
          {props.children}
        </div>
      </UpdateIndexCtx>
    </TimelineRowCtx.Provider>
  );
}

/** Called first in each test, so none sees another's link. */
function freshWorld() {
  Object.assign(world, {
    link: linkFixture(),
    shell: {},
    phase: "connected",
    lead: null,
    bursts: 0,
  });
}

const live = () => document.querySelector<HTMLElement>("[data-live-card]");
const step = (id: string) => live()?.querySelector<HTMLElement>(`[data-step="${id}"]`);
const one = (cards: ReadonlyArray<LeadCard>): ReadonlyArray<Reply> => [{ id: "m1", cards }];

it("draws one live card, in the newest reply, and one line in the older ones", async () => {
  freshWorld();
  await using screen = await render(
    <Chat
      replies={[
        { id: "m1", cards: [update("Opened it")] },
        { id: "m2", cards: [update("Fixed a failing test", { kind: "checks" })] },
        { id: "m3", cards: [review()] },
      ]}
    />,
  );
  expect(document.querySelectorAll("[data-live-card]")).toHaveLength(1);
  expect(document.querySelector('[data-reply="m3"] [data-live-card]')).not.toBeNull();
  expect(document.querySelectorAll("[data-update-mention]")).toHaveLength(2);
  await screen.getByRole("button", { name: /Opened it/ }).click();
  expect(showLiveCard).toHaveBeenCalledWith(PR_KEY);
  expect(live()?.textContent).toContain("app #84");

  const toggle = screen.getByRole("button", { name: "3 updates" });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  expect(live()?.textContent).toContain("Fixed a failing test");
});

it("never shows an agent's review as an approval, and has no way to merge", async () => {
  freshWorld();
  await using _screen = await render(<Chat replies={one([review()])} />);
  expect(step("review")?.dataset.stepStatus).toBe("said");
  expect(step("review")?.textContent).toContain("Thanos says this version looks good");
  expect(step("review")?.textContent).toContain("Not a GitHub approval");
  const buttons = [...document.querySelectorAll("[data-live-card] button, [data-live-card] a")];
  expect(buttons.some((button) => /merge/i.test(button.textContent ?? ""))).toBe(false);
});

it("says when the pull request moved past the review", async () => {
  freshWorld();
  await using _screen = await render(<Chat replies={one([review({ head: "bbbbbbb1" })])} />);
  expect(step("review")?.textContent).toContain("New version since review");
  expect(step("merge")?.textContent).toContain("Needs a review");
});

it("asks for a review with the existing message and opens the pull request", async () => {
  freshWorld();
  await using screen = await render(<Chat replies={one([update("Opened it")])} />);
  await screen.getByRole("link", { name: "Open" }).click();
  expect(openPullRequest.mock.calls.at(-1)).toMatchObject([{}, PR_URL]);
  await screen.getByRole("button", { name: "Review" }).click();
  expect(onSendAppMessage).toHaveBeenLastCalledWith(
    expect.stringContaining(PR_URL),
    expect.stringMatching(/^card-choice:100:0:.+:m1$/),
  );
  await vi.waitFor(() => {
    const choices = [...document.querySelectorAll("[data-card-choice]")];
    expect(choices.map((choice) => choice.textContent).join()).toContain("You chose: Review");
  });
});

it("draws running checks, and many of them as one bar", async () => {
  freshWorld();
  world.link = linkFixture(
    { checksState: "pending" },
    { checkCounts: { headSha: HEAD, passed: 11, failed: 0, running: 3, total: 14 } },
  );
  await using screen = await render(<Chat replies={one([update("Pushed")])} />);
  expect(step("checks")?.textContent).toContain("11 of 14 passed");
  expect(step("checks")?.querySelector("[data-check-bar]")?.children).toHaveLength(14);
  expect(live()?.textContent).toContain("3 checks to finish");
  world.link = linkFixture(
    { checksState: "pending" },
    { checkCounts: { headSha: HEAD, passed: 90, failed: 0, running: 30, total: 120 } },
  );
  await screen.rerender(<Chat replies={one([update("Pushed ")])} />);
  expect(step("checks")?.querySelector("[data-check-bar]")?.children).toHaveLength(2);
});

it("announces a failed check once, not on first sight", async () => {
  freshWorld();
  world.link = linkFixture({ checksState: "pending" });
  await using screen = await render(<Chat replies={one([update("Pushed")])} />);
  const status = () => live()?.querySelector('[role="status"]')?.textContent;
  expect(status()).toBe("");
  world.link = linkFixture({ checksState: "failing" }, { failedChecks: ["web_tests"] });
  await screen.rerender(<Chat replies={one([update("Pushed ")])} />);
  expect(status()).toContain("a check failed");
  expect(step("checks")?.textContent).toContain("web_tests failed");
  expect(step("checks")?.getAttribute("aria-current")).toBe("step");
});

it("celebrates only a merge it saw happen", async () => {
  freshWorld();
  await using screen = await render(<Chat replies={one([update("Ready")])} />);
  expect(world.bursts).toBe(0);
  world.link = linkFixture({ state: "merged", mergedAt: "2026-12-01T10:42:00.000Z" });
  await screen.rerender(<Chat replies={one([update("Ready ")])} />);
  expect(world.bursts).toBe(1);
  expect(step("build") ?? null).toBeNull();
  await screen.unmount();
  await using _again = await render(<Chat replies={one([update("Ready")])} />);
  expect(world.bursts).toBe(1);
});

it("shows last known facts plainly while disconnected", async () => {
  freshWorld();
  world.phase = "connecting";
  await using _screen = await render(<Chat replies={one([update("Pushed")])} />);
  expect(live()?.dataset.liveState).toBe("stale");
  expect(live()?.textContent).toContain("Last known state");
  expect(step("checks")?.dataset.stepStatus).toBe("todo");
  expect(step("merge")?.textContent).toContain("Unknown now");
});

it("claims nothing about a pull request that is not linked", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat linked={false} replies={one([update("All 14 checks passed")])} />,
  );
  expect(live()?.dataset.liveState).toBe("unlinked");
  expect(live()?.textContent).toContain('Agent said: "All 14 checks passed"');
  expect(document.querySelector("[data-step]")).toBeNull();
});

it("waits for the first read, then says it has not happened", async () => {
  freshWorld();
  world.link = { ...linkFixture(null), linkedAt: "2999-01-01T00:00:00.000Z" };
  await using screen = await render(<Chat replies={one([update("Opened")])} />);
  expect(live()?.dataset.liveState).toBe("loading");
  await screen.unmount();
  world.link = linkFixture(null);
  await using _late = await render(<Chat replies={one([update("Opened")])} />);
  expect(live()?.dataset.liveState).toBe("not-read");
});

it("turns the report line into the card and leaves merging to the lead in a delegated chat", async () => {
  freshWorld();
  world.lead = { id: "lead" };
  await using _screen = await render(
    <Chat
      replies={[
        {
          id: "m1",
          cards: [],
          line: { type: "line", pr: PR_URL, text: "all checks passed, approved" },
        },
      ]}
    />,
  );
  expect(step("review")?.textContent).toContain("Not reported here");
  expect(step("merge")?.textContent).toContain("Lead decides");
  expect(live()?.textContent).not.toContain("all checks passed, approved");
});

it("shows a task without a pull request and a release's steps", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat
      replies={[
        {
          id: "m1",
          cards: [
            { type: "update", kind: "building", text: "Writing the parser", task: "Tidy cards" },
            {
              type: "release",
              version: "0.6.2",
              state: "progress",
              summary: "Live update cards.",
              pr: PR_URL,
              steps: [
                { id: "notes", state: "done" },
                { id: "checks", state: "done" },
                { id: "draft", state: "now" },
                { id: "publish", state: "todo" },
              ],
            },
          ],
        },
      ]}
    />,
  );
  const text = document.body.textContent ?? "";
  expect(text).toContain('Agent said: "Writing the parser"');
  expect(text).toContain("Steps reported by the agent");
  // The pull request passed; that says nothing about main's checks on the release commit.
  expect(text).toContain("Reported done");
  expect(text).not.toContain("Passing");
});

it.each([
  ["no worktree", "building", { pullRequests: [], worktreePath: null }, false],
  ["its own worktree", "building", { pullRequests: [], worktreePath: "/worktrees/bob" }, true],
  ["a worktree to review in", "reviewing", { pullRequests: [], worktreePath: "/wt" }, false],
  // A thread with several is not one pull request's card, but it has them.
  ["pull requests already", "building", { worktreePath: "/worktrees/bob" }, false],
] as const)("a task in a thread with %s", async (_name, kind, shell, steps) => {
  freshWorld();
  world.shell = shell;
  await using screen = await render(
    <Chat
      replies={one([
        {
          type: "update",
          kind,
          text: "Measuring the checks",
          task: "Faster checks",
          agent: "Bob",
          threadId: "child",
        },
      ])}
    />,
  );
  expect(step("merge") != null).toBe(steps);
  const text = live()?.textContent ?? "";
  expect(text.includes("No pull request yet")).toBe(steps);
  expect(text).toContain('Agent said: "Measuring the checks"');
  await expect.element(screen.getByRole("button", { name: "Open thread" })).toBeVisible();
});

it("keeps a serious finding's own card", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat replies={one([review({ verdict: "changes", high: 1, summary: "Leaks a token" })])} />,
  );
  expect(step("review")?.dataset.stepStatus).toBe("bad");
  expect(document.querySelector('[data-lead-card="review"]')).not.toBeNull();
});

it("points a delegated result at the live card", async () => {
  freshWorld();
  await using screen = await render(
    <Chat replies={one([update("Opened it")])}>
      <PullRequestMention url={PR_URL} />
    </Chat>,
  );
  showLiveCard.mockClear();
  await screen.getByRole("link", { name: /Show card/ }).click();
  expect(showLiveCard).toHaveBeenCalledWith(PR_KEY);
});

it.each([
  [300, "light"],
  [375, "dark"],
  [640, "dark"],
] as const)("fits %i px in %s mode", async (width, theme) => {
  freshWorld();
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    world.link = linkFixture(
      {
        title: `Averylongunbrokenwordinthetitle${"x".repeat(60)} and more`,
        baseBranch: "release/a-very-long-branch-name-that-goes-on-and-on",
        mergeability: "conflicting",
        checksState: "pending",
      },
      { checkCounts: { headSha: HEAD, passed: 11, failed: 0, running: 3, total: 14 } },
    );
    await using _screen = await render(
      <Chat
        width={width}
        replies={[
          { id: "m1", cards: [update("Opened it with a very long explanation of what it does")] },
          { id: "m2", cards: [review({ head: "bbbbbbb1" })] },
        ]}
      />,
    );
    const chat = document.querySelector<HTMLElement>('[data-testid="chat"]');
    expect(chat?.scrollWidth).toBe(chat?.clientWidth);
    const card = live();
    expect(card?.scrollWidth).toBeLessThanOrEqual(card?.clientWidth ?? 0);
    for (const element of card?.querySelectorAll("*") ?? []) {
      expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(
        (card?.getBoundingClientRect().right ?? 0) + 1,
      );
    }
  } finally {
    document.documentElement.classList.remove("dark");
  }
});

it("names the owner and any host that is not GitHub", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat
      linked={false}
      replies={one([update("Opened", { pr: "https://github.com/attacker/app/pull/84" })])}
    >
      <PullRequestMention url="https://evil.com/o/app/pull/84" />
    </Chat>,
  );
  expect(live()?.textContent).toContain("attacker/app #84");
  const mention = document.querySelector("[data-pull-request-mention]");
  expect(mention?.textContent).toContain("evil.com/o/app #84");
});

it("keeps a reviewer's block when another reviewer approves later", async () => {
  freshWorld();
  await using screen = await render(
    <Chat
      replies={[
        { id: "m1", cards: [review({ verdict: "blocked" })] },
        { id: "m2", cards: [review({ reviewer: "Walter" })] },
      ]}
    />,
  );
  expect(step("review")?.textContent).toContain("Thanos: blocked");
  await screen.rerender(
    <Chat
      replies={[
        { id: "m1", cards: [review({ verdict: "blocked" })] },
        { id: "m2", cards: [review()] },
      ]}
    />,
  );
  expect(step("review")?.textContent).toContain("Thanos says this version looks good");
});

it("says a release step's state to a screen reader when a note takes its place", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat
      replies={one([
        {
          type: "release",
          version: "0.6.2",
          state: "failed",
          summary: "Cards.",
          steps: [
            { id: "notes", state: "done", note: "Written" },
            { id: "draft", state: "failed", note: "Upload stopped" },
          ],
        },
      ])}
    />,
  );
  expect(step("notes")?.textContent).toContain("Reported done");
  expect(step("draft")?.textContent).toContain("Failed");
});

it("keeps a card's place in its reply when others fold", async () => {
  freshWorld();
  await using screen = await render(
    <Chat
      replies={one([
        update("Opened it"),
        { type: "needs_you", question: "Ship it?", options: ["Yes", "No"] },
      ])}
    />,
  );
  await screen.getByRole("button", { name: "Yes" }).click();
  expect(onSendAppMessage).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.stringMatching(/^card-choice:1:0:.+:m1$/),
  );
});

it("keeps the words a card had no room for, also once it folds", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat
      replies={[
        { id: "m1", cards: [update("Opened it")], more: [["The whole of a long text"]] },
        { id: "m2", cards: [update("Fixed it")], more: [["Another long text"]] },
      ]}
    />,
  );
  const words = [...document.querySelectorAll("[data-lead-card-more]")].map((e) => e.textContent);
  expect(words).toEqual(["The whole of a long text", "Another long text"]);
});

it("offers no Review for an update that doesn't name its pull request", async () => {
  freshWorld();
  world.lead = null;
  await using screen = await render(
    <Chat replies={one([update("Opened it"), { type: "update", kind: "fix", text: "No link" }])} />,
  );
  await expect.element(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
});

it.each([
  ["medium only", { medium: 3 }, "3 medium"],
  ["every count", { high: 0, medium: 3, low: 2 }, "0 high · 3 medium · 2 low"],
  ["high", { high: 1, medium: 2, low: 0 }, "1 high · 2 medium · 0 low"],
] as const)(
  "shows a review's findings and never calls it ready: %s",
  async (_name, counts, text) => {
    freshWorld();
    world.link = linkFixture({ reviewDecision: "approved" });
    await using screen = await render(
      <Chat
        replies={[
          { id: "m1", cards: [review(counts)] },
          { id: "m2", cards: [update("Reviewed")] },
        ]}
      />,
    );
    expect(step("review")?.textContent).toContain(text);
    // The folded line and the update row both say it, before any long summary.
    expect(document.querySelector("[data-update-mention]")?.textContent).toContain(text);
    await screen.getByRole("button", { name: "2 updates" }).click();
    expect(live()?.querySelector("li time")?.parentElement?.textContent).toContain(text);
    for (const card of document.querySelectorAll("[data-live-card], [data-update-mention]")) {
      expect(card.textContent).not.toMatch(
        /looks good|open it to merge|open to merge|approved on github/i,
      );
    }
  },
);

it("keeps every reviewer's counts on the card", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat
      replies={[
        { id: "m1", cards: [review({ medium: 3 })] },
        { id: "m2", cards: [review({ reviewer: "Walter", low: 4 })] },
      ]}
    />,
  );
  expect(step("review")?.textContent).toContain("Thanos: 3 medium");
  expect(step("review")?.textContent).toContain("Walter: 4 low");
  expect(step("merge")?.textContent).toContain("Findings to fix");
  expect(live()?.textContent).toContain("Next: fix what Thanos found");
});

it("still shows the counts once merged", async () => {
  freshWorld();
  world.link = linkFixture({ state: "merged", mergedAt: "2026-12-01T10:42:00.000Z" });
  await using _screen = await render(<Chat replies={one([review({ medium: 3 })])} />);
  expect(live()?.textContent).toContain("Thanos: 3 medium");
});

it("calls a review with only low findings good, with its count", async () => {
  freshWorld();
  await using _screen = await render(
    <Chat replies={one([review({ high: 0, medium: 0, low: 2 })])} />,
  );
  expect(step("review")?.textContent).toContain("looks good");
  expect(step("review")?.textContent).toContain("0 high · 0 medium · 2 low");
});

/** Every state the live card can be in. */
const CARD_STATES: ReadonlyArray<readonly [string, object]> = [
  ["not read or read failed", { link: linkFixture(null) }],
  ["reading", { link: { ...linkFixture(null), linkedAt: "2999-01-01T00:00:00.000Z" } }],
  ["open", {}],
  ["draft", { link: linkFixture({ isDraft: true }) }],
  ["checks unknown", { link: linkFixture({ checksState: null }) }],
  ["checks running", { link: linkFixture({ checksState: "pending" }) }],
  ["checks failing", { link: linkFixture({ checksState: "failing" }) }],
  ["merge unknown", { link: linkFixture({ mergeability: "unknown" }) }],
  ["conflicts", { link: linkFixture({ mergeability: "conflicting" }) }],
  ["rebase needed", { link: linkFixture({ rebaseRequired: true }) }],
  ["review required", { link: linkFixture({ reviewDecision: "review-required" }) }],
  ["changes asked", { link: linkFixture({ reviewDecision: "changes-requested" }) }],
  ["approved", { link: linkFixture({ reviewDecision: "approved" }) }],
  ["new commit", { link: linkFixture({ headSha: "f".repeat(40) }) }],
  ["reads differ", { link: linkFixture({}, { headSha: "f".repeat(40) }) }],
  ["run awaits approval", { link: linkFixture({}, { awaitingApproval: ["ci"] }) }],
  ["merged", { link: linkFixture({ state: "merged", mergedAt: "2026-12-01T10:42:00.000Z" }) }],
  ["closed", { link: linkFixture({ state: "closed" }) }],
  ["disconnected", { phase: "connecting" }],
  ["delegated", { lead: { id: "lead" } }],
  ["unlinked since", { link: { ...linkFixture(), number: 99 } }],
];
const FINDINGS: ReadonlyArray<readonly [string, ReadonlyArray<LeadCard>, ReadonlyArray<string>]> = [
  ["medium only", [review({ medium: 3 })], ["3 medium"]],
  ["every count", [review({ high: 0, medium: 3, low: 2 })], ["0 high", "3 medium", "2 low"]],
  ["high", [review({ high: 1, medium: 2, low: 0 })], ["1 high", "2 medium", "0 low"]],
  ["asked for changes", [review({ verdict: "changes", medium: 3 })], ["3 medium"]],
  ["blocked", [review({ verdict: "blocked", medium: 3 })], ["3 medium"]],
  ["approved again without counts", [review({ medium: 3 }), review()], ["3 medium"]],
  ["approved again, no commit", [review({ high: 1 }), review({ head: undefined })], ["1 high"]],
  ["another approves", [review({ medium: 3 }), review({ reviewer: "Walter" })], ["3 medium"]],
];
it.each(
  CARD_STATES.flatMap(([state, set]) =>
    FINDINGS.map(([name, cards, counts]) => ({ state, set, name, cards, counts })),
  ),
)("never hides findings or says ready: $state, $name", async ({ set, cards, counts }) => {
  for (const last of [[], [update("Pushed")]]) {
    freshWorld();
    Object.assign(world, set);
    const replies = [...cards, ...last].map((card, at) => ({ id: `m${at}`, cards: [card] }));
    await using screen = await render(<Chat replies={replies} />);
    // Before the updates are opened: what the user sees at once.
    for (const count of counts) expect(live()?.innerText).toContain(count);
    await screen.getByRole("button", { name: /\d updates?$/ }).click();
    expect(live()?.querySelectorAll("li time")).toHaveLength(replies.length);
    const all = document.querySelectorAll("[data-live-card], [data-update-mention]");
    for (const { textContent } of all) {
      expect(textContent).not.toMatch(
        /looks good|to merge|ready|approved on github|nothing blocks/i,
      );
    }
  }
});

it("shows every verdict before the pull request is first read", async () => {
  freshWorld();
  world.link = linkFixture(null);
  await using _screen = await render(
    <Chat
      replies={one([
        review({ verdict: "blocked" }),
        review({ reviewer: "Walter", verdict: "changes", low: 1 }),
      ])}
    />,
  );
  expect(live()?.textContent).toContain("Thanos: Blocked");
  expect(live()?.textContent).toContain("Walter: Needs changes · 1 low");
  expect(live()?.textContent).toContain("Not a GitHub approval");
  expect(document.querySelector("[data-step]")).toBeNull();
});

it("lets only given zeros or a newer commit's review clear findings", async () => {
  for (const clean of [review({ high: 0, medium: 0 }), review({ head: "bbbbbbb1" })]) {
    freshWorld();
    await using _screen = await render(
      <Chat
        replies={[
          { id: "m1", cards: [review({ medium: 3 })] },
          { id: "m2", cards: [clean] },
        ]}
      />,
    );
    expect(step("merge")?.textContent).not.toContain("Findings to fix");
  }
});
