import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId, type OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { decodeLeadCard, type LeadCard } from "@t3tools/shared/leadCards";
import { readLeadReply } from "@t3tools/shared/leadReader";
import { Atom, AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { selectOpenArtifact, useArtifactViewerStore } from "../../artifactViewerStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentThreadDetails } from "../../state/threads";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { toVznAgent, type VznAgent } from "./agents";
import type * as AgentWorkspace from "./useAgentWorkspace";
import { VznActionCardRow } from "./VznActionCard";
import { VznDelegateResultGate } from "./VznDelegateResultCard";
import { VznLeadCards } from "./VznLeadCards";
import { VznLeadFallbackCards } from "./VznLeadFallbackCard";

vi.mock("../../assets/assetUrls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../assets/assetUrls")>()),
  useAssetUrlState: (_environmentId: unknown, resource: { readonly path?: string } | null) => ({
    _tag: resource?.path?.startsWith("slow") ? "Loading" : "Failure",
  }),
}));

const crew = vi.hoisted((): { agents: VznAgent[] | null } => ({ agents: null }));
vi.mock("./useAgentWorkspace", async (importOriginal) => {
  const original = await importOriginal<typeof AgentWorkspace>();
  return {
    ...original,
    useVznAgents: () => {
      const real = original.useVznAgents();
      return crew.agents === null ? real : { ...real, agents: crew.agents };
    },
  };
});

const cards: ReadonlyArray<LeadCard> = [
  {
    type: "done",
    threadId: "not-in-this-project",
    result: "The loader fix is merged.",
    pr: "https://github.com/o/r/pull/57",
  },
  { type: "needs_you", question: "Delete the old domain?", options: ["Yes", "Keep it"] },
  {
    type: "stat",
    title: "Today",
    items: [
      { label: "Threads", value: "4" },
      { label: "PRs merged", value: "2" },
    ],
  },
];

it("shows a lead's cards and sends a picked option as the person", async () => {
  const onSendAppMessage = vi.fn(async (_message: string, _messageId?: string) => undefined);
  const ctx = {
    threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
    activeThreadEnvironmentId: EnvironmentId.make("env"),
    timestampFormat: "locale",
    onSendAppMessage,
    onOpenThread: vi.fn(),
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznLeadCards sourceId="reply" cards={cards} />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const text = document.querySelector("[data-lead-cards]")?.textContent ?? "";
  expect(text).toContain("The loader fix is merged.");
  expect(text).toContain("o/r#57");
  expect(text).toContain("PRs merged");

  await screen.getByRole("button", { name: "Keep it" }).click();
  expect(onSendAppMessage).toHaveBeenCalledWith(
    expect.stringMatching(/"Keep it" on your card "Delete the old domain\?"/),
    expect.stringMatching(/^card-choice:1:1:[\w-]+:reply$/),
  );
  await expect.element(screen.getByText("You chose: Keep it")).toBeVisible();

  await expect.element(screen.getByRole("button", { name: "Yes" })).toBeDisabled();

  // The PR is not linked to a thread in this project, so it gets no Merge or Review button,
  // and an unknown thread id gets no "Open thread" link.
  expect(document.querySelector('[data-lead-card="done"]')?.textContent).not.toContain("Merge");
  expect(document.querySelector('[data-lead-card="done"]')?.textContent).not.toContain("Review");
  expect(document.querySelector('[data-lead-card="done"] [data-reply-thread]')).toBeNull();
  expect(onSendAppMessage).toHaveBeenCalledTimes(1);
});

const question: LeadCard = { type: "needs_you", question: "Merge?", options: ["Merge", "Wait"] };

async function renderDecisions(
  decisions: ReadonlyArray<LeadCard>,
  onSendAppMessage: (text: string, messageId?: string) => Promise<void>,
  extra: ReactNode = null,
) {
  const thread = Atom.make<unknown>(null);
  const spy = vi
    .spyOn(environmentThreadDetails, "quietThreadAtom")
    .mockReturnValue(thread as never);
  const registry = AtomRegistry.make();
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <TimelineRowCtx.Provider value={{ ...leadCtx(), onSendAppMessage }}>
        <div className="max-w-xl p-4">
          <VznLeadCards sourceId="reply" cards={decisions} />
          {extra}
        </div>
      </TimelineRowCtx.Provider>
    </RegistryContext.Provider>,
  );
  return {
    screen,
    /** The thread as the server saved it, with these taps. */
    save: (runs: ReadonlyArray<object>, ...ids: ReadonlyArray<string>) =>
      registry.set(thread, {
        projection: {
          messages: ids.map((id) => ({ id, role: "user", runId: null, text: "The exact text" })),
          runs,
          visibleTurnItems: [],
        },
      }),
    [Symbol.asyncDispose]: async () => {
      spy.mockRestore();
      await screen[Symbol.asyncDispose]();
    },
  };
}

it("shows a saved choice on its own card and leaves one with the same question open", async () => {
  const send = vi.fn(async () => undefined);
  await using view = await renderDecisions([question, question], send);
  const tap = "card-choice:1:0:n:reply";
  view.save([], tap);
  await expect.element(view.screen.getByText("You chose: Merge")).toBeVisible();
  const buttons = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-lead-card="needs_you"] button')]
      .filter((button) => button.textContent !== "Show message")
      .map((button) => button.disabled);
  expect(buttons()).toEqual([false, false, true, true]);
  view.save([{ id: "run", userMessageId: tap, status: "cancelled", startedAt: null }], tap);
  await vi.waitFor(() => expect(buttons()).toEqual([false, false, false, false]));
  expect(send).not.toHaveBeenCalled();
});

it("shows the exact message sent, and offers a visible resend once its run failed", async () => {
  const send = vi.fn(async () => undefined);
  await using view = await renderDecisions([question], send);
  const tap = "card-choice:0:0:n:reply";
  view.save([{ id: "run", userMessageId: tap, status: "completed", startedAt: "now" }], tap);
  await view.screen.getByRole("button", { name: "Show message" }).click();
  await expect.element(view.screen.getByText("The exact text")).toBeVisible();
  expect(view.screen.getByRole("button", { name: "Send again" }).elements()).toHaveLength(0);
  view.save([{ id: "run", userMessageId: tap, status: "failed", startedAt: "now" }], tap);
  await view.screen.getByRole("button", { name: "Send again" }).click();
  // No id, so it shows as an ordinary message.
  expect(send).toHaveBeenCalledExactlyOnceWith("The exact text");
  // Locked until the saved thread shows the new run, so a second click cannot send it twice.
  await expect.element(view.screen.getByRole("button", { name: "Send again" })).toBeDisabled();
  view.save([{ id: "run", userMessageId: tap, status: "failed", startedAt: null }], tap);
  await expect.element(view.screen.getByRole("button", { name: "Merge" })).toBeEnabled();
});

it("offers the resend again when it was not sent", async () => {
  const send = vi.fn().mockRejectedValue(new Error("Offline"));
  await using view = await renderDecisions([question], send);
  const tap = "card-choice:0:0:n:reply";
  view.save([{ id: "run", userMessageId: tap, status: "failed", startedAt: "now" }], tap);
  const again = view.screen.getByRole("button", { name: "Send again" });
  await again.click();
  await expect.element(again).toBeEnabled();
});

it("shows a delegate's offer as answered, and closes it when a newer one came", async () => {
  const offer = (id: string) => ({
    id,
    role: "user",
    runId: null,
    text: `Delegated task ${id} [completed]:\nPick one.\n\n\`\`\`vzn-choices\n{"question":"Which way?","options":[{"label":"Left"},{"label":"Right"}]}\n\`\`\``,
    delegatedCompletion: { taskIds: [id] },
  });
  const thread = Atom.make<unknown>(null);
  const spies = [
    vi.spyOn(environmentThreadDetails, "quietThreadAtom").mockReturnValue(thread as never),
    vi.spyOn(environmentThreadDetails, "threadAtom").mockReturnValue(thread as never),
  ];
  using _spies = { [Symbol.dispose]: () => spies.forEach((spy) => spy.mockRestore()) };
  const registry = AtomRegistry.make();
  const save = (...messages: ReadonlyArray<object>) =>
    registry.set(thread, {
      projection: { messages, runs: [], visibleTurnItems: [], subagents: [] },
    });
  save(offer("one"));
  const send = vi.fn(async (_text: string, _messageId?: string) => undefined);
  const ctx = { ...leadCtx(), onSendAppMessage: send };
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <TimelineRowCtx.Provider value={ctx}>
        <VznDelegateResultGate
          threadRef={ctx.threadRef!}
          messageId="one"
          text={offer("one").text}
          createdAt="2026-12-02T10:00:00.000Z"
          fallback={null}
        />
      </TimelineRowCtx.Provider>
    </RegistryContext.Provider>,
  );
  const right = screen.getByRole("button", { name: /Right/ });
  await right.click();
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/"Right" on your card "Which way\?"/),
    expect.stringMatching(/^card-choice:0:1:[\w-]+:one$/),
  );
  save(offer("one"), {
    id: send.mock.calls[0]![1]!,
    role: "user",
    runId: null,
    text: send.mock.calls[0]![0],
  });
  await expect.element(screen.getByText("You chose: Right")).toBeVisible();
  await screen.getByRole("button", { name: "Show message" }).click();
  await expect.element(screen.getByText(/I tapped "Right"/)).toBeVisible();

  save(offer("one"), offer("two"));
  await vi.waitFor(() => {
    const open = [
      ...document.querySelectorAll<HTMLButtonElement>("[data-delegate-choices] button"),
    ];
    expect(open.filter((button) => !button.disabled)).toHaveLength(0);
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps a pull request's choice after its buttons are gone", async () => {
  const done: LeadCard = { type: "done", result: "Fixed.", pr: "https://github.com/o/r/pull/5" };
  await using view = await renderDecisions([done], async () => undefined);
  view.save([], "card-choice:100:0:n:reply", "card-choice:0:0:n:reply");
  await expect.element(view.screen.getByText("You chose: Review")).toBeVisible();
  await expect.element(view.screen.getByText("You chose: Merge")).toBeVisible();
  expect(view.screen.getByRole("button", { name: "Merge" }).elements()).toHaveLength(0);
});

it("keeps the choice on a migration after it was applied", async () => {
  await using view = await renderDecisions(
    [],
    async () => undefined,
    <VznActionCardRow
      id="migration"
      projectedItem={
        {
          sourceThreadId: "lead",
          sourceItemId: "migration",
          item: {
            id: "migration",
            type: "command_execution",
            status: "completed",
            input: "supabase migration up",
            output: "Applying migration add_users",
            exitCode: 0,
            completedAt: null,
          },
        } as unknown as OrchestrationV2ProjectedTurnItem
      }
    />,
  );
  expect(document.querySelector("[data-card-choice]")?.textContent).toBe("");
  view.save([], "card-choice:0:0:n:migration");
  await expect.element(view.screen.getByText("You chose: Apply")).toBeVisible();
  expect(view.screen.getByRole("button", { name: "Apply" }).elements()).toHaveLength(0);
});

it("sends a double tap once", async () => {
  const send = vi.fn(() => new Promise<void>(() => {}));
  await using view = await renderDecisions([question], send);
  const merge = view.screen.getByRole("button", { name: "Merge" });
  (merge.element() as HTMLButtonElement).click();
  (merge.element() as HTMLButtonElement).click();
  await expect.element(view.screen.getByText("You chose: Merge")).toBeVisible();
  expect(send).toHaveBeenCalledTimes(1);
});

it("opens the card again and says so when the tap was not sent", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  await using view = await renderDecisions([question], send);
  const wait = view.screen.getByRole("button", { name: "Wait" });
  await wait.click();
  await expect.element(view.screen.getByText("Your choice was not sent. Tap again.")).toBeVisible();
  await expect.element(wait).toBeEnabled();
  await wait.click();
  await expect.element(view.screen.getByText("You chose: Wait")).toBeVisible();
  expect(send).toHaveBeenCalledTimes(2);
});

it("shows options past the fourth as text", async () => {
  const card = decodeLeadCard({ ...question, options: ["A1", "B1", "C1", "D1", "E1", "F1"] });
  await using view = await renderDecisions([card!], async () => undefined);
  await expect.element(view.screen.getByText(/E1 · F1/)).toBeVisible();
  expect(document.querySelectorAll('[data-lead-card="needs_you"] button')).toHaveLength(4);
});

function leadCtx() {
  return {
    threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
    activeThreadEnvironmentId: EnvironmentId.make("env"),
    timestampFormat: "locale",
    onSendAppMessage: vi.fn(),
    onOpenThread: vi.fn(),
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
}

it("opens an HTML report in the artifact viewer and Markdown in the files viewer", async () => {
  const openFile = vi.fn();
  const original = useRightPanelStore.getState().openFile;
  useRightPanelStore.setState({ openFile });
  useArtifactViewerStore.setState({ itemByThreadKey: {} });
  const ctx = leadCtx();
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          sourceId="reply"
          cards={[
            {
              type: "report",
              title: "Security audit",
              summary: "Two medium issues, no blockers.",
              path: "./reports/audit.html",
            },
            {
              type: "report",
              title: "Release notes",
              summary: "What changed in 0.5.9.",
              path: "reports/notes.md",
            },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  try {
    await screen.getByRole("button", { name: "Open report Security audit" }).click();
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), ctx.threadRef)).toEqual({
      kind: "page",
      threadRef: ctx.threadRef,
      path: "reports/audit.html",
      name: "audit.html",
    });
    await screen.getByRole("button", { name: "Open report Release notes" }).click();
    expect(openFile).toHaveBeenCalledWith(ctx.threadRef, "reports/notes.md");
  } finally {
    useArtifactViewerStore.setState({ itemByThreadKey: {} });
    useRightPanelStore.setState({ openFile: original });
  }
});

it("says a report outside the project cannot be shown", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        sourceId="reply"
        cards={[{ type: "report", title: "Notes", summary: "Elsewhere.", path: "/etc/notes.md" }]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByText("Can't show this file")).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("shows a done card's GitHub link by name and opens it through the shell", async () => {
  const release = "https://github.com/YuvrajxGarg/vzn/releases/tag/v0.5.11";
  const run = "https://github.com/o/r/actions/runs/46712345678";
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          sourceId="reply"
          cards={[
            { type: "done", result: "v0.5.11 is out.", link: release },
            { type: "needs_you", question: "Rerun it?", options: ["Yes"], link: run },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  try {
    const done = document.querySelector('[data-lead-card="done"]');
    expect(done?.textContent).toContain("v0.5.11 is out.");
    expect(done?.textContent).toContain("Release v0.5.11");
    expect(done?.textContent).toContain("YuvrajxGarg/vzn");
    // No pull request, so no PR row and no Merge or Review button.
    expect(done?.textContent).not.toContain("Merge");
    expect(document.querySelector('[data-lead-card="needs_you"]')?.textContent).toContain(
      "Run 46712345678",
    );

    await screen.getByRole("link", { name: /Release v0\.5\.11/ }).click();
    expect(opened).toHaveBeenCalledWith(release, "_blank", "noopener,noreferrer");
    expect(opened).toHaveBeenCalledTimes(1);
  } finally {
    opened.mockRestore();
  }
});

it("shows an agent's review as its own word, with no merge button", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          sourceId="reply"
          cards={[
            {
              type: "review",
              threadId: "not-in-this-project",
              reviewer: "thanos",
              verdict: "approve",
              summary: "Safe to ship.",
              high: 0,
              medium: 1,
              low: 3,
              pr: "https://github.com/o/r/pull/7",
            },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const card = document.querySelector('[data-lead-card="review"]');
  expect(card?.textContent).toContain("Agent review, not a GitHub approval");
  expect(card?.textContent).toContain("Looks good");
  expect(card?.textContent).toContain("0 high · 1 medium · 3 low");
  await expect.element(screen.getByRole("link", { name: /Pull request #7/ })).toBeVisible();
  // Neither a merge or review action, nor a link to a thread outside this project.
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("shows a review in green only when it counted no high or medium finding", async () => {
  const review = { type: "review", reviewer: "a", summary: "s", verdict: "approve" } as const;
  await using _screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        sourceId="reply"
        cards={[
          review,
          { ...review, high: 0 },
          { ...review, medium: 0 },
          { ...review, high: 1, medium: 0 },
          { ...review, high: 0, medium: 1 },
          { ...review, high: 0, medium: 0 },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  const badges = [...document.querySelectorAll('[data-lead-card="review"] [data-slot="badge"]')];
  expect(badges.map((badge) => badge.className.includes("success"))).toEqual([
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
});

it("folds a release's changes", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        sourceId="reply"
        cards={[
          {
            type: "release",
            version: "0.5.12",
            state: "draft",
            summary: "Ready to check.",
            changes: ["One", "Two", "Three", "Four"],
            link: "https://github.com/o/r/releases/tag/v0.5.12",
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByText("Draft")).toBeVisible();
  await expect.element(screen.getByText("Reported by the agent")).toBeVisible();
  expect(document.querySelectorAll('[data-lead-card="release"] li')).toHaveLength(2);
  await screen.getByRole("button", { name: "Show all 4 changes" }).click();
  await expect.element(screen.getByText("Four")).toBeVisible();
  await screen.getByRole("button", { name: "Show fewer changes" }).click();
  expect(document.querySelectorAll('[data-lead-card="release"] li')).toHaveLength(2);
});

it("tells a screenshot still loading from one that is not available", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        sourceId="reply"
        cards={[
          {
            type: "screenshots",
            items: [
              { label: "Home", path: "slow.png" },
              { label: "Settings", path: "gone.png" },
            ],
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByRole("img", { name: "Loading Home" })).toBeVisible();
  await expect
    .element(screen.getByRole("img", { name: "Settings is not available" }))
    .toBeVisible();
  expect(document.querySelectorAll("[data-screenshot-missing]")).toHaveLength(1);
});

it("shows a quiet placeholder for screenshots the server will not serve", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        sourceId="reply"
        cards={[
          {
            type: "screenshots",
            items: [
              { label: "After", path: "y.png" },
              { label: "Before", path: "x.png" },
            ],
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByRole("img", { name: "Before is not available" })).toBeVisible();
  expect(document.querySelector("[data-screenshots-compare]")).not.toBeNull();
  expect(
    [...document.querySelectorAll("figcaption")].map((caption) => caption.textContent),
  ).toEqual(["Before", "After"]);
  expect(document.querySelectorAll("img")).toHaveLength(0);
});

it("shows the words of a card it cannot read, and never its code", async () => {
  const text = [
    "```vzn-card",
    '{"type":"needs_you","ask":"Ship it today?","options":[',
    "```",
    "```vzn-card",
    '{"type":"poll","title":"Pick a name"}',
    "```",
    "```vzn-card",
    '{"type":"handoff"',
  ].join("\n");
  await using screen = await render(
    <VznLeadFallbackCards reply={readLeadReply(text, { streaming: true })} />,
  );
  await expect.element(screen.getByText(/Ship it today\?/)).toBeVisible();
  await expect.element(screen.getByText(/Pick a name/)).toBeVisible();
  await expect.element(screen.getByText("Writing a card…")).toBeVisible();
  expect(document.body.textContent).not.toMatch(/[{}]|vzn-card/);
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("shows a review with no clear verdict neutrally, with the extra words inside its card", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[{ type: "review", reviewer: "thanos", summary: "Safe to ship.", low: 3 }]}
        more={[["Verdict: approved"]]}
        sourceId="reply"
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByText("No clear verdict")).toBeVisible();
  await expect.element(screen.getByText("Verdict: approved")).toBeVisible();
  expect(document.querySelector('[data-slot="badge"]')?.className).not.toContain("success");
});

it.each([280, 640])("lines up a stat card's values and labels at %ipx", async (width) => {
  const values = ["4", "Parallel builds", "Split test jobs", "Waiting for your review!", "98%"];
  for (const count of [1, 3, 5, 6]) {
    const items = [...values, "ABCDEFGHIJKLMNOPQRSTUVWX"]
      .slice(0, count)
      .map((value, at) => ({ label: `#${at}`, value }));
    await using screen = await render(
      <div style={{ width }}>
        <VznLeadCards sourceId="reply" cards={[{ type: "stat", items }]} />
      </div>,
    );
    const rows = new Map<number, Array<{ value: number; label: number }>>();
    for (const item of screen.container.querySelectorAll("dl > div")) {
      const value = item.querySelector("dd")!;
      // Measured before the mark below, which can wrap an unbroken value.
      const label = item.querySelector("dt")!.getBoundingClientRect().top;
      expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth);
      // An empty inline box sits on the value's first baseline.
      const mark = document.createElement("span");
      mark.className = "inline-block";
      value.prepend(mark);
      const top = Math.round(item.getBoundingClientRect().top);
      const row = rows.get(top) ?? [];
      row.push({
        value: mark.getBoundingClientRect().bottom,
        label,
      });
      rows.set(top, row);
      mark.remove();
    }
    if (width === 640 && count > 1) expect(rows.size).toBeLessThan(count);
    for (const [first, ...others] of rows.values()) {
      for (const other of others) {
        expect(other.value).toBeCloseTo(first!.value, 0);
        expect(other.label).toBeCloseTo(first!.label, 0);
      }
    }
  }
});

const layoutCtx = {
  threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
  activeThreadEnvironmentId: EnvironmentId.make("env"),
  timestampFormat: "locale",
} as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];

it.each([280, 640])(
  "keeps a done card inside its space with no empty row at %ipx",
  async (width) => {
    const pr = "https://github.com/o/r/pull/57";
    await using screen = await render(
      <TimelineRowCtx.Provider value={layoutCtx}>
        <div style={{ width }}>
          <VznLeadCards sourceId="reply" cards={[{ type: "done", result: "W".repeat(90), pr }]} />
        </div>
      </TimelineRowCtx.Provider>,
    );
    const card = screen.container.querySelector("article")!.getBoundingClientRect();
    const link = screen.container.querySelector("article > a")!.getBoundingClientRect();
    expect(card.width).toBeLessThanOrEqual(width);
    // Only the card's own padding and border.
    expect(card.bottom - link.bottom).toBeCloseTo(13, 0);
  },
);

it("starts handoff names together with and without a face", async () => {
  crew.agents = [
    toVznAgent({ name: "bob", description: "", prompt: "" } as Parameters<typeof toVznAgent>[0]),
  ];
  try {
    const items = ["Bob", "Helper"].map((agent) => ({ agent, task: "Check it" }));
    await using screen = await render(
      <TimelineRowCtx.Provider value={layoutCtx}>
        <VznLeadCards sourceId="reply" cards={[{ type: "handoff", items }]} />
      </TimelineRowCtx.Provider>,
    );
    const rows = [...screen.container.querySelectorAll("li")];
    expect(rows.map((row) => row.querySelector(".lucide-bot") === null)).toEqual([true, false]);
    const [face, plain] = rows.map(
      (row) => row.querySelector("span.font-medium")!.getBoundingClientRect().left,
    );
    expect(plain).toBeCloseTo(face!, 0);
  } finally {
    crew.agents = null;
  }
});
