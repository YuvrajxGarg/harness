import type { LeadCard, ReleaseCard, ReviewCard, UpdateCard } from "@t3tools/shared/leadCards";
import { leadReplyText, readLeadReply, type LeadReply } from "@t3tools/shared/leadReader";
import { PULL_REQUEST_LINE_INDEX } from "@t3tools/shared/cardTaps";
import { parsePullRequestLine, pullRequestKey } from "@t3tools/shared/pullRequestLine";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";
import { releaseProjects } from "./releaseFacts";

/**
 * Which messages mention the same pull request, task or release, so a chat draws one live card for
 * it, in the newest message, and a single line in the older ones. Built once per timeline.
 */

/** The report line `PR <url>, head <sha>, <note>`, kept as a mention with only its words. */
export interface LineMention {
  readonly type: "line";
  readonly pr: string;
  readonly text: string;
}

export type MentionCard =
  | UpdateCard
  | ReviewCard
  | ReleaseCard
  | Extract<LeadCard, { type: "done" }>
  | LineMention;

export interface Mention {
  readonly messageId: string;
  readonly at: string;
  readonly card: MentionCard;
  /** Which of the reply's cards it is, as a tap on it counts them. */
  readonly cardIndex: number;
  /** Words the card had no room for. */
  readonly more: ReadonlyArray<string>;
}

export type UpdateGroupKind = "pullRequest" | "task" | "release";

export interface UpdateGroup {
  readonly key: string;
  readonly kind: UpdateGroupKind;
  /** The pull request's link, or null for a task or release. */
  readonly url: string | null;
  /** The thread a task belongs to, or null for this chat. */
  readonly threadId: string | null;
  /** Oldest first. */
  readonly mentions: ReadonlyArray<Mention>;
  /** The newest message on screen that mentions it, where the live card sits. */
  readonly liveMessageId: string;
}

export interface UpdateLinks {
  /** A linked pull request's key to the thread whose link is read. */
  readonly anchors: ReadonlyArray<readonly [key: string, threadId: string]>;
  /** A task's thread to the one pull request it links. */
  readonly tasks: ReadonlyArray<readonly [threadId: string, key: string, url: string]>;
}

export interface MessageGroup {
  readonly group: UpdateGroup;
  /** This message's last mention of it. */
  readonly mention: Mention;
  readonly live: boolean;
}

export interface UpdateIndex {
  readonly groups: ReadonlyMap<string, UpdateGroup>;
  readonly anchors: ReadonlyMap<string, string>;
  readonly byMessage: ReadonlyMap<string, ReadonlyArray<MessageGroup>>;
}

/** The finished reply without its report line, and the line as a mention. */
export function splitPullRequestLine(text: string): {
  readonly text: string;
  readonly line: LineMention | null;
} {
  const parsed = parsePullRequestLine(text);
  return parsed === null
    ? { text, line: null }
    : { text: parsed.rest, line: { type: "line", pr: parsed.url, text: parsed.note } };
}

type ReplyMention = Pick<Mention, "card" | "cardIndex" | "more">;

/** The cards and report line that may belong to a group. `more` has each card's extra words. */
export function mentionCards(
  cards: ReadonlyArray<LeadCard>,
  line: LineMention | null,
  more: ReadonlyArray<ReadonlyArray<string>> = [],
): ReadonlyArray<ReplyMention> {
  const mentions: ReplyMention[] = [];
  for (const [cardIndex, card] of cards.entries()) {
    const extra = more[cardIndex] ?? [];
    if (card.type === "update" || card.type === "release") {
      mentions.push({ card, cardIndex, more: extra });
    } else if ((card.type === "done" || card.type === "review") && card.pr !== undefined) {
      mentions.push({ card, cardIndex, more: extra });
    }
  }
  if (line !== null) mentions.push({ card: line, cardIndex: PULL_REQUEST_LINE_INDEX, more: [] });
  return mentions;
}

/** A reply's cards, and the extra words of each. */
export function replyCards(reply: LeadReply): {
  readonly cards: ReadonlyArray<LeadCard>;
  readonly more: ReadonlyArray<ReadonlyArray<string>>;
} {
  const parts = reply.parts.flatMap((part) => (part.kind === "card" ? [part] : []));
  return { cards: parts.map((part) => part.card), more: parts.map((part) => part.more) };
}

type MessageLike = {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly streaming: boolean;
  readonly createdAt: string;
};

// A finished message's object stays the same across renders, so each is read once.
const parsedMessages = new WeakMap<object, ReadonlyArray<Mention>>();
const NONE: ReadonlyArray<Mention> = [];

function messageMentions(message: MessageLike): ReadonlyArray<Mention> {
  if (message.role !== "assistant" || message.streaming) return NONE;
  const known = parsedMessages.get(message);
  if (known !== undefined) return known;
  const mentions = textMentions(message.id, message.createdAt, message.text);
  parsedMessages.set(message, mentions);
  return mentions;
}

function textMentions(messageId: string, at: string, text: string): ReadonlyArray<Mention> {
  const reply = readLeadReply(text);
  const { cards, more } = replyCards(reply);
  const { line } = splitPullRequestLine(leadReplyText(reply));
  return mentionCards(cards, line, more).map((mention) => ({ messageId, at, ...mention }));
}

/** Text sent with `send_to_user`; what went to another thread is not this chat's. */
function sentMentions(entry: Extract<TimelineEntry, { kind: "sent-message" }>) {
  if (entry.recipientThreadId !== undefined) return NONE;
  const known = parsedMessages.get(entry);
  if (known !== undefined) return known;
  const mentions = textMentions(entry.id, entry.createdAt, entry.text);
  parsedMessages.set(entry, mentions);
  return mentions;
}

/** Every mention in the timeline, oldest first. */
export function timelineMentions(entries: ReadonlyArray<TimelineEntry>): ReadonlyArray<Mention> {
  return entries.flatMap((entry) =>
    entry.kind === "message"
      ? messageMentions(entry.message)
      : entry.kind === "sent-message"
        ? sentMentions(entry)
        : NONE,
  );
}

/** The pull requests and task threads the mentions name. */
export function mentionedKeys(mentions: ReadonlyArray<Mention>): {
  readonly pullRequests: ReadonlyArray<string>;
  readonly threads: ReadonlyArray<string>;
  /** A card's own thread, for a pull request it names. */
  readonly named: ReadonlyArray<readonly [key: string, threadId: string]>;
} {
  const pullRequests = new Set<string>();
  const threads = new Set<string>();
  const named = new Map<string, readonly [string, string]>();
  for (const { card } of mentions) {
    if (card.type === "release") {
      const key = card.pr === undefined ? null : pullRequestKey(card.pr);
      if (key !== null) pullRequests.add(key);
      continue;
    }
    const key = card.pr === undefined ? null : pullRequestKey(card.pr);
    const threadId = "threadId" in card ? card.threadId : undefined;
    if (key !== null) {
      pullRequests.add(key);
      if (threadId !== undefined) named.set(`${key} ${threadId}`, [key, threadId]);
    } else if (card.type === "update" && threadId !== undefined) {
      threads.add(threadId);
    }
  }
  return {
    pullRequests: [...pullRequests],
    threads: [...threads],
    named: [...named.values()],
  };
}

interface ThreadLike {
  readonly id: string;
  readonly environmentId: string;
  readonly projectId: string;
  readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
}

export const linkKey = (link: ThreadPullRequestLink) =>
  `${link.host}/${link.repository}#${link.number}`.toLowerCase();

/**
 * The thread whose link vouches for each mentioned pull request: this chat, then a thread a card
 * named, then any other, all in this chat's project. Pull requests no such thread links stay out.
 */
export function resolveUpdateLinks(input: {
  readonly threads: ReadonlyArray<ThreadLike>;
  readonly environmentId: string;
  readonly threadId: string | null;
  readonly mentioned: ReturnType<typeof mentionedKeys>;
}): UpdateLinks {
  const { environmentId, threadId, mentioned } = input;
  if (mentioned.pullRequests.length === 0 && mentioned.threads.length === 0 && threadId === null) {
    return { anchors: [], tasks: [] };
  }
  const current = input.threads.find(
    (thread) => thread.id === threadId && thread.environmentId === environmentId,
  );
  if (current === undefined) return { anchors: [], tasks: [] };
  const named = new Set(mentioned.named.map(([key, id]) => `${key} ${id}`));
  const wantedThreads = new Set(mentioned.threads);
  const wanted = new Set(mentioned.pullRequests);
  const tasks: Array<readonly [string, string, string]> = [];
  const project = input.threads.filter(
    (thread) => thread.environmentId === environmentId && thread.projectId === current.projectId,
  );
  const visible = new Map<string, ReadonlyArray<ThreadPullRequestLink>>();
  for (const thread of project) {
    if (!thread.pullRequests?.length) continue;
    const links = visibleThreadPullRequests(thread.pullRequests);
    visible.set(thread.id, links);
    const [only] = links;
    if (
      links.length === 1 &&
      only !== undefined &&
      (wantedThreads.has(thread.id) || thread === current)
    ) {
      tasks.push([thread.id, linkKey(only), only.url]);
      wanted.add(linkKey(only));
    }
  }
  const best = new Map<string, { readonly threadId: string; readonly rank: number }>();
  for (const thread of project) {
    for (const link of visible.get(thread.id) ?? []) {
      const key = linkKey(link);
      if (!wanted.has(key)) continue;
      const rank =
        thread === current
          ? 3
          : named.has(`${key} ${thread.id}`)
            ? 2
            : link.snapshot === null
              ? 0
              : 1;
      const known = best.get(key);
      if (known === undefined || rank > known.rank) best.set(key, { threadId: thread.id, rank });
    }
  }
  return {
    anchors: [...best].map(([key, value]) => [key, value.threadId] as const),
    tasks,
  };
}

const releaseVersion = (card: ReleaseCard) => card.version.replace(/^v/, "").toLowerCase();

/**
 * Each release card's group: its version, and its project when two projects in the chat release
 * the same version.
 */
function releaseKeys(mentions: ReadonlyArray<Mention>): ReadonlyMap<Mention, string> {
  const byVersion = new Map<string, Array<readonly [Mention, ReleaseCard]>>();
  for (const mention of mentions) {
    const { card } = mention;
    if (card.type !== "release") continue;
    const list = byVersion.get(releaseVersion(card)) ?? [];
    list.push([mention, card]);
    byVersion.set(releaseVersion(card), list);
  }
  const keys = new Map<Mention, string>();
  for (const [version, list] of byVersion) {
    const projects = releaseProjects(list.map(([, card]) => card));
    const several = new Set(projects).size > 1;
    for (const [index, [mention]] of list.entries()) {
      keys.set(mention, `release:${version}${several ? ` ${projects[index]}` : ""}`);
    }
  }
  return keys;
}

function groupOf(
  card: MentionCard,
  currentThreadId: string | null,
  anchors: ReadonlyMap<string, string>,
  tasks: ReadonlyMap<string, readonly [key: string, url: string]>,
  releaseKey: string | undefined,
): Pick<UpdateGroup, "key" | "kind" | "url" | "threadId"> | null {
  if (card.type === "release") {
    const key = releaseKey ?? `release:${releaseVersion(card)}`;
    return { key, kind: "release", url: null, threadId: null };
  }
  const prKey = card.pr === undefined ? null : pullRequestKey(card.pr);
  if (card.pr !== undefined && prKey !== null) {
    // Only a linked pull request takes over a done or review card; any other draws its own.
    if ((card.type === "done" || card.type === "review") && !anchors.has(prKey)) return null;
    return { key: prKey, kind: "pullRequest", url: card.pr, threadId: null };
  }
  if (card.type !== "update") return null;
  const threadId = card.threadId ?? null;
  const linked = tasks.get(threadId ?? currentThreadId ?? "");
  if (linked !== undefined) {
    return { key: linked[0], kind: "pullRequest", url: linked[1], threadId: null };
  }
  const key = threadId === null ? `task:own:${card.task ?? ""}` : `task:${threadId}`;
  return { key, kind: "task", url: null, threadId };
}

/** `isShown` limits where the live card may sit to messages that have a row. */
export function buildUpdateIndex(
  mentions: ReadonlyArray<Mention>,
  links: UpdateLinks,
  currentThreadId: string | null,
  isShown: (messageId: string) => boolean = () => true,
): UpdateIndex {
  const anchors = new Map(links.anchors);
  const tasks = new Map(links.tasks.map(([id, key, url]) => [id, [key, url] as const]));
  const building = new Map<
    string,
    Pick<UpdateGroup, "key" | "kind" | "url" | "threadId"> & { readonly mentions: Mention[] }
  >();
  const releases = releaseKeys(mentions);
  for (const mention of mentions) {
    const target = groupOf(mention.card, currentThreadId, anchors, tasks, releases.get(mention));
    if (target === null) continue;
    const known = building.get(target.key);
    if (known === undefined) building.set(target.key, { ...target, mentions: [mention] });
    else known.mentions.push(mention);
  }
  const groups = new Map<string, UpdateGroup>();
  const byMessage = new Map<string, MessageGroup[]>();
  for (const group of building.values()) {
    const live = group.mentions.findLast((mention) => isShown(mention.messageId));
    const liveMessageId = (live ?? group.mentions[group.mentions.length - 1])?.messageId ?? "";
    const done: UpdateGroup = { ...group, liveMessageId };
    groups.set(group.key, done);
    const last = new Map(group.mentions.map((mention) => [mention.messageId, mention]));
    for (const [messageId, mention] of last) {
      const list = byMessage.get(messageId) ?? [];
      list.push({ group: done, mention, live: messageId === liveMessageId });
      byMessage.set(messageId, list);
    }
  }
  return { groups, anchors, byMessage };
}

/** Whether the index draws this card, so it doesn't also draw as its own. */
export function foldsIntoGroup(card: LeadCard, index: UpdateIndex): boolean {
  if (card.type === "update" || card.type === "release") return true;
  if (card.type !== "done" && card.type !== "review") return false;
  const key = card.pr === undefined ? null : pullRequestKey(card.pr);
  if (key === null || !index.anchors.has(key)) return false;
  // A serious finding keeps its own card, as well as turning the Review step red.
  return !(card.type === "review" && (card.high ?? 0) > 0);
}
