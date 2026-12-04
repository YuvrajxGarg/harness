import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { cardFilePath, hasHiddenCharacters } from "./leadPaths.ts";

/**
 * Cards a lead writes as `vzn-card` blocks instead of prose: who it handed work to, a thread that
 * finished, a decision that needs the user, a few numbers, a report file to open, an agent's review,
 * a release, screenshots, or an update on a pull request. readLeadReply repairs what it can.
 */

/** Every card and status limit: the schemas, the reader and the agents' rules all use these. */
export const LEAD_CARD_LIMITS = {
  cardsPerReply: 6,
  handoff: { items: 8, agent: 60, task: 160 },
  done: { result: 240 },
  needs_you: { question: 240, options: 4, option: 60 },
  stat: { title: 80, items: 6, label: 40, value: 24 },
  report: { title: 80, summary: 240 },
  review: { reviewer: 60, summary: 240 },
  release: { version: 40, summary: 240, changes: 6, change: 160 },
  screenshots: { title: 80, items: 4, label: 40 },
  update: { text: 120, agent: 60, task: 80 },
  status: { summary: 200, threads: 30, note: 200 },
} as const;
const L = LEAD_CARD_LIMITS;

// Plain text only: one line, no angle brackets or hidden characters, so the lead's words never read
// as markup and show in the order they were written.
const PlainLine = (max: number) =>
  Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\r\n<>]*$/),
    Schema.makeFilter((value) => !hasHiddenCharacters(value) || "no hidden characters"),
  );

const PullRequestUrl = PlainLine(400).check(
  Schema.isPattern(/^https:\/\/[^\s/]+\/[^\s]+\/pull\/\d+\/?$/),
);

// An https page on github.com itself, in one of a few shapes; see parseGitHubLink.
const GitHubLink = PlainLine(400).check(
  Schema.makeFilter((value) => parseGitHubLink(value) !== null || "a github.com link"),
);

const ThreadIdField = PlainLine(200);

const HandoffCard = Schema.Struct({
  type: Schema.Literal("handoff"),
  items: Schema.Array(
    Schema.Struct({
      agent: PlainLine(L.handoff.agent),
      task: PlainLine(L.handoff.task),
      threadId: Schema.optional(ThreadIdField),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(L.handoff.items)),
});

const DoneCard = Schema.Struct({
  type: Schema.Literal("done"),
  threadId: Schema.optional(ThreadIdField),
  result: PlainLine(L.done.result),
  pr: Schema.optional(PullRequestUrl),
  link: Schema.optional(GitHubLink),
});

export const MAX_EXTRA_OPTION = 240;

const ExtraOption = PlainLine(MAX_EXTRA_OPTION);

const NeedsYouCard = Schema.Struct({
  type: Schema.Literal("needs_you"),
  threadId: Schema.optional(ThreadIdField),
  question: PlainLine(L.needs_you.question),
  options: Schema.Array(PlainLine(L.needs_you.option)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(L.needs_you.options),
  ),
  /** Options with no room for a button, shown as text; see dropInvalidOptionalFields. */
  moreOptions: Schema.optional(Schema.Array(ExtraOption)),
  link: Schema.optional(GitHubLink),
});

const StatCard = Schema.Struct({
  type: Schema.Literal("stat"),
  title: Schema.optional(PlainLine(L.stat.title)),
  items: Schema.Array(
    Schema.Struct({ label: PlainLine(L.stat.label), value: PlainLine(L.stat.value) }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(L.stat.items)),
});

// The file a card names, or "" when its path cannot be used: the card then says so and opens nothing.
const FilePath = Schema.String.check(
  Schema.makeFilter((value) => value === "" || cardFilePath(value) !== null || "a file path"),
);

const ReportCard = Schema.Struct({
  type: Schema.Literal("report"),
  title: PlainLine(L.report.title),
  summary: PlainLine(L.report.summary),
  path: FilePath,
});

const FindingCount = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(999),
);

// A pull request on github.com itself, which the app's link rules already allow.
const GitHubPullLink = PlainLine(400).check(
  Schema.makeFilter(
    (value) => parseGitHubLink(value)?.kind === "pull" || "a github.com pull request",
  ),
);

/** One step of a task or a pull request. `kind` picks an icon; it never stands for a result. */
const UpdateCard = Schema.Struct({
  type: Schema.Literal("update"),
  kind: Schema.Literals(["building", "reviewing", "fix", "checks", "waiting", "blocked"]),
  text: PlainLine(L.update.text),
  agent: Schema.optional(PlainLine(L.update.agent)),
  task: Schema.optional(PlainLine(L.update.task)),
  threadId: Schema.optional(ThreadIdField),
  pr: Schema.optional(GitHubPullLink),
});
export type UpdateCard = typeof UpdateCard.Type;

const ReviewedHead = Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,40}$/));

// What an agent concluded. It never stands for a GitHub approval and carries no merge button.
const ReviewCard = Schema.Struct({
  type: Schema.Literal("review"),
  threadId: Schema.optional(ThreadIdField),
  reviewer: PlainLine(L.review.reviewer),
  /** Absent when the agent gave none VZN knows; the card then shows no verdict. */
  verdict: Schema.optional(Schema.Literals(["approve", "changes", "blocked"])),
  summary: PlainLine(L.review.summary),
  high: Schema.optional(FindingCount),
  medium: Schema.optional(FindingCount),
  low: Schema.optional(FindingCount),
  pr: Schema.optional(GitHubPullLink),
  /** The commit the agent says it read. A claim: it only ever marks a review as out of date. */
  head: Schema.optional(ReviewedHead),
});
export type ReviewCard = typeof ReviewCard.Type;

/** In the order a release card draws them. */
export const RELEASE_STEP_IDS = ["notes", "checks", "draft", "identity", "publish"] as const;
export type ReleaseStepId = (typeof RELEASE_STEP_IDS)[number];

const ReleaseSteps = Schema.Array(
  Schema.Struct({
    id: Schema.Literals(RELEASE_STEP_IDS),
    state: Schema.Literals(["todo", "now", "done", "failed"]),
    note: Schema.optional(PlainLine(40)),
  }),
).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(RELEASE_STEP_IDS.length),
  Schema.makeFilter(
    (steps) => new Set(steps.map((step) => step.id)).size === steps.length || "each step once",
  ),
);

/** A full commit on github.com: GitHub finds a commit's runs by its whole name only. */
const RELEASE_COMMIT = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/commit\/([0-9a-f]{40})$/;
const ReleaseCommit = GitHubLink.check(Schema.isPattern(RELEASE_COMMIT));

/** The repository and commit a release is built from. */
export function releaseCommit(
  card: Pick<ReleaseCard, "commit">,
): { readonly repository: string; readonly sha: string } | null {
  const match = RELEASE_COMMIT.exec(card.commit ?? "");
  return match === null ? null : { repository: match[1]!, sha: match[2]! };
}

export const RELEASE_BUILD_OS = ["mac", "windows"] as const;
export type ReleaseBuildOs = (typeof RELEASE_BUILD_OS)[number];

const BuildTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/),
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value)) || "a real time"),
);

/** A build as the agent reports it. One on GitHub is shown from its own run when there is one. */
const ReleaseBuild = Schema.Struct({
  os: Schema.Literals(RELEASE_BUILD_OS),
  on: Schema.Literals(["github", "local"]),
  state: Schema.Literals(["waiting", "building", "built", "failed"]),
  startedAt: Schema.optional(BuildTime),
  endedAt: Schema.optional(BuildTime),
});
export type ReleaseBuild = typeof ReleaseBuild.Type;

const ReleaseBuilds = Schema.Array(ReleaseBuild).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(RELEASE_BUILD_OS.length),
  Schema.makeFilter(
    (builds) => new Set(builds.map(({ os }) => os)).size === builds.length || "each system once",
  ),
);

const ReleaseChange = PlainLine(L.release.change);

const ReleaseCard = Schema.Struct({
  type: Schema.Literal("release"),
  version: PlainLine(L.release.version).check(Schema.isPattern(/^v?\d[A-Za-z0-9.+-]*$/)),
  state: Schema.Literals(["progress", "draft", "published", "failed"]),
  summary: PlainLine(L.release.summary),
  changes: Schema.optional(
    Schema.Array(ReleaseChange).check(Schema.isMaxLength(L.release.changes)),
  ),
  link: Schema.optional(GitHubLink),
  pr: Schema.optional(GitHubPullLink),
  steps: Schema.optional(ReleaseSteps),
  commit: Schema.optional(ReleaseCommit),
  builds: Schema.optional(ReleaseBuilds),
});
export type ReleaseCard = typeof ReleaseCard.Type;

const ScreenshotsCard = Schema.Struct({
  type: Schema.Literal("screenshots"),
  title: Schema.optional(PlainLine(L.screenshots.title)),
  /** The thread whose own checkout holds the images; this chat's when absent. */
  threadId: Schema.optional(ThreadIdField),
  items: Schema.Array(
    Schema.Struct({
      label: PlainLine(L.screenshots.label),
      path: FilePath,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(L.screenshots.items)),
});

const LeadCardSchema = Schema.Union([
  HandoffCard,
  DoneCard,
  NeedsYouCard,
  StatCard,
  ReportCard,
  ReviewCard,
  ReleaseCard,
  ScreenshotsCard,
  UpdateCard,
]);
export type LeadCard = typeof LeadCardSchema.Type;
export type LeadCardType = LeadCard["type"];

/** Every card type's own fields. */
export const LEAD_CARD_FIELDS: Readonly<Record<LeadCardType, ReadonlyArray<string>>> = {
  handoff: Object.keys(HandoffCard.fields),
  done: Object.keys(DoneCard.fields),
  // VZN fills moreOptions itself; an agent's own is an unknown field.
  needs_you: Object.keys(NeedsYouCard.fields).filter((key) => key !== "moreOptions"),
  stat: Object.keys(StatCard.fields),
  report: Object.keys(ReportCard.fields),
  review: Object.keys(ReviewCard.fields),
  release: Object.keys(ReleaseCard.fields),
  screenshots: Object.keys(ScreenshotsCard.fields),
  update: Object.keys(UpdateCard.fields),
};

const decodeCard = Schema.decodeUnknownOption(LeadCardSchema);

const isThreadId = Schema.is(ThreadIdField);
const isPullRequestUrl = Schema.is(PullRequestUrl);
const isGitHubLink = Schema.is(GitHubLink);
const isTitle = Schema.is(PlainLine(L.stat.title));
const isGitHubPullLink = Schema.is(GitHubPullLink);
const isReviewedHead = Schema.is(ReviewedHead);
const isReleaseSteps = Schema.is(ReleaseSteps);
const isReleaseCommit = Schema.is(ReleaseCommit);
const isBuildTime = Schema.is(BuildTime);
const isReleaseBuild = Schema.is(ReleaseBuild);
const isReleaseBuilds = Schema.is(ReleaseBuilds);
const isAgentName = Schema.is(PlainLine(L.update.agent));
const isTask = Schema.is(PlainLine(L.update.task));
const isExtraOption = Schema.is(ExtraOption);
const isOption = Schema.is(PlainLine(L.needs_you.option));
const isReleaseChange = Schema.is(ReleaseChange);

/** Each card type's optional fields and the check each must pass to stay on the card. */
const OPTIONAL_FIELDS: Readonly<
  Record<string, Readonly<Record<string, (value: unknown) => boolean>>>
> = {
  done: { threadId: isThreadId, pr: isPullRequestUrl, link: isGitHubLink },
  needs_you: { threadId: isThreadId, link: isGitHubLink },
  stat: { title: isTitle },
  // Not the counts: a card without its findings would look safer than the review was.
  review: { threadId: isThreadId, pr: isGitHubPullLink, head: isReviewedHead },
  release: {
    changes: Array.isArray,
    link: isGitHubLink,
    pr: isGitHubPullLink,
    // All or none: a card missing its failed step would look further along than it is.
    steps: isReleaseSteps,
    commit: isReleaseCommit,
    builds: isReleaseBuilds,
  },
  update: { agent: isAgentName, task: isTask, threadId: isThreadId, pr: isGitHubPullLink },
  // Not threadId: without it the card would show another checkout's files under the same names.
  screenshots: { title: isTitle },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function withoutInvalid(
  value: Record<string, unknown>,
  fields: Readonly<Record<string, (value: unknown) => boolean>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    const check = fields[key];
    if (check === undefined || check(field)) out[key] = field;
  }
  return out;
}

/**
 * Drops optional fields that fail their own check, so one bad `pr` or `threadId` never turns the
 * whole card back into code; a missing or bad required field still does. A GitHub page the lead
 * put in `pr` (a release, say) moves to `link` when that is free.
 */
function dropInvalidOptionalFields(value: unknown): unknown {
  if (!isRecord(value) || typeof value.type !== "string") return value;
  if (value.type === "handoff") {
    return Array.isArray(value.items)
      ? {
          ...value,
          items: value.items.map((item) =>
            isRecord(item) ? withoutInvalid(item, { threadId: isThreadId }) : item,
          ),
        }
      : value;
  }
  const fields = OPTIONAL_FIELDS[value.type];
  if (fields === undefined) return value;
  const out = withoutInvalid(
    value.type === "release" && Array.isArray(value.builds)
      ? {
          ...value,
          // A wrong time costs the time, not the build's state.
          builds: value.builds.map((build) =>
            isRecord(build) && !isReleaseBuild(build)
              ? withoutInvalid(build, { startedAt: isBuildTime, endedAt: isBuildTime })
              : build,
          ),
        }
      : value,
    fields,
  );
  if (value.type === "release" && Array.isArray(out.changes)) {
    out.changes = out.changes.filter(isReleaseChange).slice(0, L.release.changes);
  }
  if (value.type === "needs_you") {
    delete out.moreOptions;
    if (Array.isArray(out.options)) {
      const fits = out.options.filter((option) => isOption(option)).slice(0, L.needs_you.options);
      const rest = [...out.options];
      for (const option of fits) rest.splice(rest.indexOf(option), 1);
      out.options = fits;
      // Only text, so a bad one is left out instead of costing the card its buttons.
      const extra = rest
        .flatMap((option) => (typeof option === "string" ? [option.trim()] : []))
        .filter(isExtraOption);
      if (extra.length > 0) out.moreOptions = extra;
    }
  }
  if (
    value.type === "done" &&
    out.pr === undefined &&
    out.link === undefined &&
    isGitHubLink(value.pr)
  ) {
    out.link = value.pr;
  }
  return out;
}

/** The card in one block's JSON, without its bad optional fields, or null when it is not a card. */
export function decodeLeadCard(value: unknown): LeadCard | null {
  // A finding under another name (`High`, `critical`) would not show, so the review would look safer.
  if (isRecord(value) && value.type === "review") {
    if (Object.keys(value).some((key) => !Object.hasOwn(ReviewCard.fields, key))) return null;
  }
  return Option.getOrNull(decodeCard(dropInvalidOptionalFields(value)));
}

export type GitHubLinkKind =
  | "release"
  | "releases"
  | "tree"
  | "tags"
  | "commit"
  | "commits"
  | "run"
  | "pull"
  | "issue"
  | "compare"
  | "repo";

export interface GitHubLinkTarget {
  readonly kind: GitHubLinkKind;
  /** Plain `[A-Za-z0-9._/-]` text for the label, or null when the URL's own text is not. */
  readonly name: string | null;
  readonly repo: string;
}

// GitHub's own top-level pages, never a repository owner.
const RESERVED_OWNERS = new Set([
  "about",
  "account",
  "api",
  "apps",
  "auth",
  "blog",
  "codespaces",
  "collections",
  "contact",
  "copilot",
  "customer-stories",
  "dashboard",
  "discussions",
  "downloads",
  "edu",
  "enterprise",
  "events",
  "explore",
  "features",
  "github-copilot",
  "home",
  "issues",
  "join",
  "login",
  "logout",
  "marketplace",
  "mobile",
  "new",
  "nonprofit",
  "notifications",
  "oauth",
  "open-source",
  "orgs",
  "organizations",
  "packages",
  "pricing",
  "pulls",
  "readme",
  "resources",
  "search",
  "security",
  "sessions",
  "session",
  "settings",
  "shop",
  "signup",
  "site",
  "solutions",
  "sponsors",
  "stars",
  "status",
  "team",
  "teams",
  "topics",
  "trending",
  "users",
  "watching",
]);

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
// A path segment in a ref, tag or range: unreserved characters and %XX escapes only.
const SEGMENT = /^(?:[A-Za-z0-9._~+-]|%[0-9A-Fa-f]{2})+$/;
const LABEL_TEXT = /^[A-Za-z0-9._/-]+$/;

/**
 * A github.com link in one of these shapes, else null: owner/repo, releases, releases/tag/X,
 * tags, tree/X, commit/SHA, commits/X, actions/runs/N, pull/N, issues/N, compare/X. The URL must
 * already be in canonical form (no `.`/`..` segments, encoded or not, no query or fragment, no
 * credentials or port), so what the label says is where the link goes.
 */
function parseGitHubLink(url: string): GitHubLinkTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.href !== url ||
    parsed.protocol !== "https:" ||
    parsed.host !== "github.com" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    url.includes("?") ||
    url.includes("#")
  ) {
    return null;
  }
  const parts = parsed.pathname.slice(1).replace(/\/$/, "").split("/");
  for (const part of parts) {
    if (!SEGMENT.test(part)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (decoded === "." || decoded === ".." || /[/\\\p{C}]/u.test(decoded)) return null;
  }
  const [owner, repoName, kind, ...rest] = parts;
  if (owner === undefined || repoName === undefined) return null;
  if (!OWNER.test(owner) || RESERVED_OWNERS.has(owner.toLowerCase()) || !REPO.test(repoName)) {
    return null;
  }
  const repo = `${owner}/${repoName}`;
  const labelText = (segments: ReadonlyArray<string>) => {
    const text = segments.join("/");
    return LABEL_TEXT.test(text) ? text : null;
  };
  const target = (k: GitHubLinkKind, name: string | null): GitHubLinkTarget => ({
    kind: k,
    name,
    repo,
  });
  const [first, second] = rest;
  switch (kind) {
    case undefined:
      return target("repo", repo);
    case "releases":
      if (rest.length === 0) return target("releases", null);
      return first === "tag" && rest.length > 1
        ? target("release", labelText(rest.slice(1)))
        : null;
    case "tags":
      return rest.length === 0 ? target("tags", null) : null;
    case "tree":
      return rest.length > 0 ? target("tree", labelText(rest)) : null;
    case "commit":
      return rest.length === 1 && first !== undefined && /^[0-9a-f]{7,40}$/i.test(first)
        ? target("commit", first.slice(0, 7))
        : null;
    case "commits":
      return rest.length > 0 ? target("commits", labelText(rest)) : null;
    case "actions":
      return rest.length === 2 &&
        first === "runs" &&
        second !== undefined &&
        /^\d{1,20}$/.test(second)
        ? target("run", second)
        : null;
    case "pull":
      return rest.length === 1 && first !== undefined && /^\d{1,10}$/.test(first)
        ? target("pull", first)
        : null;
    case "issues":
      return rest.length === 1 && first !== undefined && /^\d{1,10}$/.test(first)
        ? target("issue", first)
        : null;
    case "compare":
      return rest.length > 0 ? target("compare", labelText(rest)) : null;
    default:
      return null;
  }
}

/**
 * What a GitHub link points at, for a short name such as "Release v0.5.11", "Commit abc1234" or
 * "Run 4671…". Null for anything not an allowed GitHub link.
 */
export function gitHubLinkTarget(url: string): GitHubLinkTarget | null {
  return isGitHubLink(url) ? parseGitHubLink(url) : null;
}
