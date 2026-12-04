import type { LeadCard } from "@t3tools/shared/leadCards";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import { linkFixture, PR_KEY, PR_URL } from "./updateCards.test-fixtures";
import {
  buildUpdateIndex,
  foldsIntoGroup,
  mentionedKeys,
  resolveUpdateLinks,
  splitPullRequestLine,
  timelineMentions,
} from "./updateIndex";

const fence = (body: unknown) => `\`\`\`vzn-card\n${JSON.stringify(body)}\n\`\`\``;
const update = (more: object = {}) =>
  fence({ type: "update", kind: "fix", text: "Fixed a test", pr: PR_URL, ...more });
const LINE = `PR ${PR_URL}, head a1b2c3d4, checks and reviews pending`;

const entries = (texts: ReadonlyArray<string>, role = "assistant") =>
  texts.map((text, index) => ({
    kind: "message",
    id: `m${index}`,
    message: {
      id: `m${index}`,
      role,
      text,
      streaming: false,
      createdAt: `2026-12-01T10:${String(index % 60).padStart(2, "0")}:00.000Z`,
    },
  })) as unknown as ReadonlyArray<TimelineEntry>;

const thread = (id: string, links = [linkFixture()], projectId = "p") => ({
  id,
  environmentId: "env",
  projectId,
  pullRequests: links,
});

function indexOf(
  texts: ReadonlyArray<string>,
  threads: Parameters<typeof resolveUpdateLinks>[0]["threads"],
  isShown?: (id: string) => boolean,
) {
  const mentions = timelineMentions(entries(texts));
  const links = resolveUpdateLinks({
    threads,
    environmentId: "env",
    threadId: "lead",
    mentioned: mentionedKeys(mentions),
  });
  return buildUpdateIndex(mentions, links, "lead", isShown);
}

describe("the update index", () => {
  it("keeps the live card in the newest message, in any spelling of the link", () => {
    const index = indexOf(
      [update(), `Done.\n${LINE}`, update({ pr: "https://github.com/O/App/pull/84" })],
      [thread("lead")],
    );
    expect([...index.groups.keys()]).toEqual([PR_KEY]);
    expect(index.groups.get(PR_KEY)?.mentions).toHaveLength(3);
    expect(["m0", "m1", "m2"].map((id) => index.byMessage.get(id)?.[0]?.live)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("draws one row for a message that mentions a pull request twice", () => {
    const index = indexOf([`${update()}\n${update({ kind: "checks" })}`], [thread("lead")]);
    expect(index.byMessage.get("m0")).toHaveLength(1);
  });

  it("falls back to the newest message on screen", () => {
    const index = indexOf([update(), update()], [thread("lead")], (id) => id === "m0");
    expect(index.groups.get(PR_KEY)?.liveMessageId).toBe("m0");
  });

  it("ignores the user's messages and bad cards", () => {
    expect(timelineMentions(entries([update(), LINE], "user"))).toEqual([]);
    expect(timelineMentions(entries([update({ kind: "merged" })]))).toEqual([]);
  });

  it("reads a pull request only from threads of this chat's project", () => {
    const read = (threads: Parameters<typeof resolveUpdateLinks>[0]["threads"]) =>
      indexOf([update()], threads).anchors.get(PR_KEY);
    expect(read([thread("lead", []), thread("other", undefined, "elsewhere")])).toBeUndefined();
    expect(read([thread("lead", []), thread("child")])).toBe("child");
    expect(read([thread("child"), thread("lead")])).toBe("lead");
    expect(read([thread("lead", [linkFixture(null)]), thread("child")])).toBe("lead");
  });

  it("moves a task to its thread's only pull request", () => {
    const task = fence({ type: "update", kind: "building", text: "Building", threadId: "child" });
    expect([...indexOf([task], [thread("lead", [])]).groups.keys()]).toEqual(["task:child"]);
    expect([...indexOf([task], [thread("lead", []), thread("child")]).groups.keys()]).toEqual([
      PR_KEY,
    ]);
  });

  it("folds done and review cards only into a linked pull request, never a high finding", () => {
    const review = (high: number): LeadCard => ({
      type: "review",
      reviewer: "thanos",
      verdict: "changes",
      summary: "One leak",
      high,
      pr: PR_URL,
    });
    const done: LeadCard = { type: "done", threadId: "t", result: "Built", pr: PR_URL };
    const linked = indexOf([fence(done)], [thread("lead")]);
    expect(foldsIntoGroup(done, linked)).toBe(true);
    expect(foldsIntoGroup(review(0), linked)).toBe(true);
    expect(foldsIntoGroup(review(1), linked)).toBe(false);
    const unlinked = indexOf([fence(done)], [thread("lead", [])]);
    expect(foldsIntoGroup(done, unlinked)).toBe(false);
    expect(unlinked.groups.size).toBe(0);
  });

  it("joins a release's versions", () => {
    const release = (version: string) =>
      fence({ type: "release", version, state: "draft", summary: "Draft" });
    expect(indexOf([release("v1.2.0"), release("1.2.0")], [thread("lead")]).groups.size).toBe(1);
  });

  it("keeps two projects' releases of the same version apart", () => {
    const of = (repository: string, sha: string) =>
      fence({
        type: "release",
        version: "1.2.0",
        state: "progress",
        summary: "Builds",
        commit: `https://github.com/${repository}/commit/${sha.repeat(40)}`,
      });
    const index = indexOf(
      [of("o/mine", "a"), of("o/other", "b"), of("o/mine", "c")],
      [thread("lead")],
    );
    expect([...index.groups.values()].map((group) => group.mentions.length)).toEqual([2, 1]);
  });

  it("leaves a report line that is not exact as text", () => {
    expect(splitPullRequestLine(`Done.\n${LINE}`)).toEqual({
      text: "Done.",
      line: { type: "line", pr: PR_URL, text: "checks and reviews pending" },
    });
    const wrong = "Done.\nPR https://github.com/o/app/pull/84, head nope";
    expect(splitPullRequestLine(wrong)).toEqual({ text: wrong, line: null });
  });

  it("keeps one live card each for 100 pull requests in a chat of 2,000 messages", () => {
    const links = Array.from({ length: 100 }, (_, index) => ({
      ...linkFixture(),
      number: index + 1,
      url: `https://github.com/o/app/pull/${index + 1}`,
    }));
    const texts = Array.from({ length: 2000 }, (_, index) =>
      update({ pr: `https://github.com/o/app/pull/${(index % 100) + 1}` }),
    );
    const index = indexOf(texts, [thread("lead", links)]);
    expect(index.groups.size).toBe(100);
    const live = [...index.byMessage.values()].flat().filter((entry) => entry.live);
    expect(live).toHaveLength(100);
  });

  it("reads a finished message only once", () => {
    const list = entries([update()]);
    expect(timelineMentions(list)[0]).toBe(timelineMentions(list)[0]);
  });
});
