/**
 * A readable stand-in for the `vzn-status` and `vzn-card` blocks agents write, for clients that
 * don't draw those cards (mobile today): a title, one line per item and its links, as Markdown.
 */

import { CARD_REVIEW_OFFSET } from "./cardTaps.ts";
import {
  gitHubLinkTarget,
  RELEASE_BUILD_OS,
  RELEASE_STEP_IDS,
  type LeadCard,
  type LeadCardType,
} from "./leadCards.ts";
import {
  cardFilePath,
  isSafeReportPath,
  isSafeScreenshotPath,
  stripHiddenCharacters,
} from "./leadPaths.ts";
import {
  readLeadReply,
  type LeadPart,
  type LeadStatus,
  type LeadStatusState,
} from "./leadReader.ts";

/** One plain line: no markup, no newlines, Markdown punctuation escaped. */
function plain(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  // Stripped again after the cut, which may split an emoji that hides its parts.
  const line = stripHiddenCharacters(
    stripHiddenCharacters(value.replace(/[\t\r\n\u2028\u2029]+/g, " "))
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, max),
  );
  return line === "" ? null : line.replace(/([\\`*_[\]#|~])/g, "\\$1");
}

/** A report path relative to `root`, or null when it points outside it. */
export function reportPathWithin(value: string, root: string | null | undefined): string | null {
  const named = isSafeReportPath(value) ? cardFilePath(value) : null;
  if (named === null) return null;
  // `~` is the home folder the root itself is in.
  const home = named.startsWith("~/")
    ? /^(?:\/(?:Users|home)\/[^/]+|\/root)(?=\/)/.exec(root ?? "")
    : null;
  if (named.startsWith("~/") && home === null) return null;
  const path = home === null ? named : `${home[0]}${named.slice(1)}`;
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) {
    const relative = path.replace(/^(?:\.\/)+/, "");
    return relative === "" ? null : relative;
  }
  if (!root) return null;
  const base = root.replaceAll("\\", "/").replace(/\/+$/, "");
  return base !== "" && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null;
}

const REVIEW_VERDICTS = {
  approve: "Looks good",
  changes: "Needs changes",
  blocked: "Blocked",
} as const;
const RELEASE_STATES = {
  progress: "In progress",
  draft: "Draft",
  published: "Published",
  failed: "Failed",
} as const;

const RELEASE_STEP_NAMES = {
  notes: "Notes",
  checks: "Checks",
  draft: "Draft",
  identity: "Identity",
  publish: "Publish",
} as const;
const RELEASE_BUILD_NAMES = { mac: "Mac build", windows: "Windows build" } as const;

const RELEASE_BUILD_STATES = {
  waiting: "Waiting",
  building: "Building",
  built: "Built",
  failed: "Failed",
} as const;

const RELEASE_STEP_STATES = {
  todo: "not yet",
  now: "now",
  done: "reported done",
  failed: "failed",
} as const;

const PR_URL = /^https:\/\/[^\s/()<>]+\/([^\s()<>]+)\/pull\/(\d+)\/?$/;

const STATUS_HEADINGS: ReadonlyArray<readonly [LeadStatusState, string]> = [
  ["working", "Still working"],
  ["waiting", "Waiting for you"],
  ["parked", "Parked"],
  ["done", "Done"],
];

const FALLBACK_TITLES: Readonly<Record<LeadCardType, string>> = {
  handoff: "Handed off",
  done: "Done",
  needs_you: "Needs you",
  stat: "Numbers",
  report: "Report",
  review: "Agent review, not a GitHub approval",
  release: "Release, reported by the agent",
  screenshots: "Screenshots",
  update: "Update",
};

function statusMarkdown({ summary, threads }: LeadStatus): string {
  const lines = [`**${threads.length === 1 ? "1 thread" : `${threads.length} threads`}**`];
  if (summary !== null) lines.push(text(summary));
  for (const [state, heading] of STATUS_HEADINGS) {
    const rows = threads.filter((thread) => (thread.state ?? "parked") === state);
    if (rows.length === 0) continue;
    lines.push("", `**${heading}**`);
    for (const row of rows) lines.push(`- ${plain(row.note) ?? "A thread"}`);
  }
  return lines.join("\n");
}

const text = (value: string) => plain(value, value.length) ?? "";

const pullRequestLink = (url: string | undefined): string | null => {
  const pr = url === undefined ? null : gitHubLinkTarget(url);
  return pr === null ? null : `[${text(pr.repo)}#${pr.name}](${url})`;
};

/** Words from a broken card. A link in them is not an allowed one, so it must not become a link here. */
const inertText = (value: string) =>
  text(value)
    .replaceAll("://", ":// ")
    .replace(/\bwww\./gi, "www. ");

const fileMarkdown = (path: string, usable: (path: string) => boolean) =>
  path === ""
    ? "can't show this file"
    : usable(path)
      ? `\`${path}\``
      : `\`${path}\` (can't show this file)`;

/** What was picked on one card: its option, and for a pull request whether a review was asked. */
interface CardChoice {
  readonly option?: number | undefined;
  readonly review?: boolean;
}

function cardMarkdown(card: LeadCard, picked: CardChoice = {}): string {
  switch (card.type) {
    case "handoff":
      return [
        "**Handed off**",
        ...card.items.map((item) => `- ${text(item.agent)}: ${text(item.task)}`),
      ].join("\n");
    case "done": {
      const pr = card.pr === undefined ? null : PR_URL.exec(card.pr);
      const link = card.link === undefined ? null : gitHubLinkTarget(card.link);
      return [
        [
          `✓ ${text(card.result)}`,
          ...(pr === null ? [] : [`([${plain(pr[1])}#${pr[2]}](${pr[0]}))`]),
          ...(link === null ? [] : [`([${text(link.repo)}](${card.link}))`]),
        ].join(" "),
        ...(picked.review ? ["✓ You chose: Review"] : []),
        ...(picked.option === undefined ? [] : ["✓ You chose: Merge"]),
      ].join("\n");
    }
    case "needs_you": {
      const link = card.link === undefined ? null : gitHubLinkTarget(card.link);
      const chosen = picked.option === undefined ? undefined : card.options[picked.option];
      return [
        `**Needs you:** ${text(card.question)}`,
        ...(chosen === undefined
          ? [[...card.options, ...(card.moreOptions ?? [])].map(text).join(" · ")]
          : [`✓ You chose: ${text(chosen)}`]),
        ...(link === null ? [] : [`[${text(link.repo)}](${card.link})`]),
      ].join("\n");
    }
    case "stat": {
      const items = card.items.map((item) => `${text(item.label)} **${text(item.value)}**`);
      return `${card.title === undefined ? "" : `**${text(card.title)}:** `}${items.join(" · ")}`;
    }
    case "report":
      return `**📄 ${text(card.title)}:** ${text(card.summary)}\n${fileMarkdown(card.path, isSafeReportPath)}`;
    case "review": {
      const pr = card.pr === undefined ? null : gitHubLinkTarget(card.pr);
      const facts = [
        ...(card.high === undefined ? [] : [`${card.high} high`]),
        ...(card.medium === undefined ? [] : [`${card.medium} medium`]),
        ...(card.low === undefined ? [] : [`${card.low} low`]),
        ...(pr === null ? [] : [`[${text(pr.repo)}#${pr.name}](${card.pr})`]),
      ].join(" · ");
      return [
        "Agent review, not a GitHub approval",
        `**${text(card.reviewer)}: ${card.verdict === undefined ? "No clear verdict" : REVIEW_VERDICTS[card.verdict]}**`,
        text(card.summary),
        ...(facts === "" ? [] : [facts]),
      ].join("\n");
    }
    case "release": {
      const link = card.link === undefined ? null : gitHubLinkTarget(card.link);
      return [
        "Reported by the agent",
        `**Release ${text(card.version)}: ${RELEASE_STATES[card.state]}**`,
        text(card.summary),
        ...RELEASE_STEP_IDS.flatMap((id) => {
          const step = card.steps?.find((candidate) => candidate.id === id);
          if (step === undefined) return [];
          const note = step.note === undefined ? "" : ` (${text(step.note)})`;
          return [`- ${RELEASE_STEP_NAMES[id]}: ${RELEASE_STEP_STATES[step.state]}${note}`];
        }),
        ...RELEASE_BUILD_OS.flatMap((os) => {
          const build = card.builds?.find((candidate) => candidate.os === os);
          if (build === undefined) return [];
          return [`- ${RELEASE_BUILD_NAMES[os]}: ${RELEASE_BUILD_STATES[build.state]}`];
        }),
        ...(card.changes ?? []).map((change) => `- ${text(change)}`),
        ...(card.pr === undefined ? [] : ["", pullRequestLink(card.pr) ?? ""]),
        ...(link === null
          ? []
          : ["", `[${link.kind === "release" ? "Open release" : text(link.repo)}](${card.link})`]),
      ].join("\n");
    }
    case "update": {
      const link = pullRequestLink(card.pr);
      return `${text(card.text)}${link === null ? "" : ` (${link})`}`;
    }
    case "screenshots":
      return [
        `**${card.title === undefined ? "Screenshots" : text(card.title)}**`,
        ...card.items.map(
          (item) => `- ${text(item.label)}: ${fileMarkdown(item.path, isSafeScreenshotPath)}`,
        ),
      ].join("\n");
  }
}

function partMarkdown(part: LeadPart, picked?: CardChoice): string {
  switch (part.kind) {
    case "text":
      return part.text;
    case "card":
      return [
        cardMarkdown(part.card, picked),
        ...part.more.map((line) => `- ${inertText(line)}`),
      ].join("\n");
    case "status":
      return [statusMarkdown(part.status), ...part.more.map((line) => `- ${inertText(line)}`)].join(
        "\n",
      );
    case "fallback": {
      const title = part.cardType === null ? null : FALLBACK_TITLES[part.cardType];
      const lines = part.lines.map(inertText).filter((line) => line !== "");
      if (title === null)
        return lines.length === 0 ? "A card that could not be read" : lines.join("\n\n");
      return [`**${title}**`, ...lines.map((line) => `- ${line}`)].join("\n");
    }
    case "pending":
      return "*Writing a card…*";
  }
}

/**
 * The reply with each block swapped for its readable Markdown; a broken one reads as its plain
 * words, never as code. `streaming` shows a placeholder for a block still being written.
 */
export function leadBlocksToMarkdown(
  reply: string,
  options: {
    readonly streaming?: boolean;
    readonly handoff?: LeadCard | undefined;
    /** The option picked on each answered card, by the card's place among the reply's cards. */
    readonly choices?: ReadonlyMap<number, number>;
  } = {},
): string {
  const read = readLeadReply(reply, options).parts;
  // A handoff VZN recorded and the agent left out goes last.
  const all: ReadonlyArray<LeadPart> =
    options.handoff === undefined
      ? read
      : [...read, { kind: "card", card: options.handoff, more: [] }];
  let cardIndex = 0;
  return all
    .map((part, index, parts) => {
      const at = part.kind === "card" ? cardIndex++ : -1;
      const markdown = partMarkdown(part, {
        option: options.choices?.get(at),
        review: options.choices?.has(at + CARD_REVIEW_OFFSET) === true && at !== -1,
      });
      const next = parts[index + 1];
      if (next === undefined) return markdown;
      // Two blocks in a row would otherwise run into one paragraph.
      return `${markdown}${(part.kind !== "text" && next.kind !== "text") || next === all[read.length] ? "\n\n" : "\n"}`;
    })
    .join("");
}

/** The report files a reply's cards open, with their titles. */
export function reportCards(
  reply: string,
): ReadonlyArray<{ readonly title: string; readonly path: string }> {
  return readLeadReply(reply).parts.flatMap((part) =>
    part.kind === "card" && part.card.type === "report"
      ? [{ title: part.card.title, path: part.card.path }]
      : [],
  );
}
