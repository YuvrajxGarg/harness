import type { OrchestrationV2TurnItem, WorktreeSetupStage } from "@t3tools/contracts";
import {
  toolGroupAction,
  type ToolGroupAction,
  type WorkLogPresentationEntry,
} from "@t3tools/client-runtime/work-log/presentation";
import { isJavaScriptReplTool } from "@t3tools/shared/toolActivity";

import { commandPhrase, type CommandPhrase, type LiveVerb } from "../liveStatus";
import type { PixelActivityId } from "./pixelActivities";

/** The kind of work each tool action is. */
export const ACTION_ACTIVITY: Record<ToolGroupAction, PixelActivityId> = {
  "link-pr": "linking",
  "unlink-pr": "linking",
  "list-prs": "pullRequest",
  "watch-pr": "monitoring",
  "unwatch-pr": "pullRequest",
  read: "reading",
  edit: "editing",
  command: "running",
  "thread-create": "delegating",
  browser: "browser",
  device: "device",
  "code-search": "searching",
  search: "browsing",
  other: "tool",
  update: "thinking",
};

/** The kind of work each item type is, when its tool says nothing more exact. */
export const ITEM_ACTIVITY: Record<OrchestrationV2TurnItem["type"], PixelActivityId> = {
  notification: "receiving",
  user_message: "thinking",
  assistant_message: "writing",
  reasoning: "thinking",
  proposed_plan: "planning",
  todo_list: "planning",
  user_input_request: "waitingForYou",
  file_change: "editing",
  command_execution: "running",
  file_search: "searching",
  web_search: "browsing",
  approval_request: "approval",
  secret_request: "waitingForYou",
  link_request: "waitingForYou",
  feedback_request: "waitingForYou",
  checkpoint: "remembering",
  run_interrupt_request: "stopped",
  run_interrupt_result: "stopped",
  system_notice: "warning",
  error: "failed",
  compaction: "compacting",
  handoff: "delegating",
  fork: "working",
  thread_created: "delegating",
  subagent: "delegating",
  dynamic_tool: "tool",
};

export const COMMAND_ACTIVITY: Record<CommandPhrase, PixelActivityId> = {
  tests: "testing",
  install: "installing",
  commit: "committing",
  push: "pushing",
  "pull-request": "pullRequest",
  build: "building",
  check: "checking",
  github: "connecting",
  read: "reading",
  other: "running",
};

/**
 * The picture of a crew status. Each verb covers several kinds of work (`running` is any tool, not
 * only a command), so its picture must be true of all of them, and its word stays the plain verb.
 */
export const VERB_ACTIVITY: Record<LiveVerb, PixelActivityId> = {
  thinking: "thinking",
  researching: "searching",
  writing: "writing",
  running: "working",
  delegating: "delegating",
  planning: "planning",
};

export const SETUP_STAGE_ACTIVITY: Record<WorktreeSetupStage["id"], PixelActivityId> = {
  fetch: "downloading",
  checkout: "settingUp",
  submodules: "downloading",
  "setup-script": "running",
  agent: "settingUp",
};

// Pictures that say the agent waits or has ended. They never move.
const STILL_ACTIVITIES: ReadonlySet<PixelActivityId> = new Set([
  "waitingForYou",
  "approval",
  "stopped",
  "warning",
  "failed",
  "done",
]);

// Commands commandPhrase leaves as "other" or "read" that are clear from their first words.
const COMMAND_PATTERNS: ReadonlyArray<readonly [PixelActivityId, RegExp]> = [
  ["merging", /(?:^|[;&|]\s*)(?:git\s+(?:merge|rebase|cherry-pick)|gh\s+pr\s+merge)\b/],
  ["reverting", /(?:^|[;&|]\s*)git\s+(?:revert|reset|restore)\b/],
  ["comparing", /(?:^|[;&|]\s*)(?:git\s+diff|diff|cmp)\b/],
  ["downloading", /(?:^|[;&|]\s*)(?:git\s+(?:fetch|pull|clone)|wget)\b/],
  ["searching", /(?:^|[;&|]\s*)(?:rg|grep|ag|find|fd)\b/],
  ["exploring", /(?:^|[;&|]\s*)(?:ls|tree)\b/],
  ["cleaning", /(?:^|[;&|]\s*)(?:rm|rmdir|trash)\s/],
  ["sorting", /(?:^|[;&|]\s*)sort\b/],
  ["counting", /(?:^|[;&|]\s*)wc\b/],
  ["waiting", /(?:^|[;&|]\s*)sleep\b/],
  ["deploying", /(?:^|[;&|]\s*)(?:vercel|fly|wrangler|netlify)\s+(?:deploy|publish)\b/],
  ["releasing", /(?:^|[;&|]\s*)(?:gh\s+release\s+create|npm\s+publish)\b/],
  ["branching", /(?:^|[;&|]\s*)git\s+(?:switch|checkout|branch|worktree)\b/],
  ["history", /(?:^|[;&|]\s*)git\s+(?:log|blame|reflog|show)\b/],
  ["remembering", /(?:^|[;&|]\s*)git\s+stash\b/],
  ["querying", /(?:^|[;&|]\s*)(?:psql|sqlite3|mysql|mongosh|redis-cli)\b/],
  ["containers", /(?:^|[;&|]\s*)(?:docker|podman|kubectl)\b/],
  ["moving", /(?:^|[;&|]\s*)(?:mv|cp|rsync)\s/],
  ["packing", /(?:^|[;&|]\s*)(?:tar|zip|unzip|gzip|gunzip)\b/],
  ["uploading", /(?:^|[;&|]\s*)scp\s/],
  ["connecting", /(?:^|[;&|]\s*)(?:ssh|ping)\s/],
  ["analyzing", /(?:^|[;&|]\s*)(?:awk|jq)\b/],
  ["filming", /(?:^|[;&|]\s*)ffmpeg\b/],
  ["signingIn", /(?:^|[;&|]\s*)(?:gh|npm|pnpm)\s+(?:auth\s+)?login\b/],
  ["securing", /(?:^|[;&|]\s*)(?:npm|pnpm|yarn)\s+audit\b/],
  ["coding", /(?:^|[;&|]\s*)(?:node|python3?|ruby|deno|bun)\s/],
  ["debugging", /(?:^|[;&|]\s*)(?:lldb|gdb)\b/],
];

const TOOL_PATTERNS: ReadonlyArray<readonly [PixelActivityId, RegExp]> = [
  ["merging", /pull_request_merge/],
  ["reviewing", /pull_request_(?:review|diff)|code_review|reportfindings/],
  ["pullRequest", /pull_request/],
  ["remembering", /memory_(?:suggest|save|write|add)|remember/],
  ["receiving", /task_status|taskoutput/],
  ["delegating", /delegate_task|create_threads|thread_launch|^(?:task|agent)$/],
  ["messaging", /thread_send|send_message|sendmessage|send_to_user/],
  ["waiting", /background_wait|thread_wait|wait_for|schedulewakeup/],
  ["waitingForYou", /askuserquestion|request_secret/],
  ["filming", /generate_video|recording_start/],
  ["imaging", /generate_image|image_generation|imagegen/],
  ["generating", /html_render|html_preview|^artifact$/],
  ["speaking", /text_to_speech|voice_speak/],
  ["computer", /(?:^|_)computer$/],
  ["browser", /^(?:t3_)?preview_|^browser_/],
  ["device", /^device_/],
  ["planning", /todowrite|taskcreate|taskupdate|enterplanmode|exitplanmode/],
  ["scheduling", /schedule(?:d)?_task/],
  ["querying", /(?:^|_)(?:sql|query_database)$/],
  ["searching", /toolsearch|(?:^|_)search$|grep|glob/],
  ["configuring", /configure$|theme_set$/],
];

function commandActivity(command: string): PixelActivityId {
  const wrapped = /^\S*sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim());
  // Text inside quotes is data, so `echo 'x; git push'` is not a push.
  const text = (wrapped?.[2] ?? command.trim()).replace(/'[^']*'|"[^"]*"/g, "''");
  const phrase = commandPhrase(text);
  if (phrase === "other" || phrase === "read" || phrase === "github" || phrase === "pull-request") {
    for (const [activity, pattern] of COMMAND_PATTERNS) if (pattern.test(text)) return activity;
  }
  return COMMAND_ACTIVITY[phrase];
}

function toolName(entry: WorkLogPresentationEntry): string {
  if (entry.structuredPayload?.type === "dynamic_tool")
    return entry.structuredPayload.toolName ?? "";
  return entry.itemType === "dynamic_tool" ? (entry.toolTitle ?? "") : "";
}

/** What a live row shows the agent doing, from the tool it called. */
export function toolActivity(entry: WorkLogPresentationEntry): PixelActivityId {
  if (entry.itemType === "reasoning" || entry.tone === "thinking") return "thinking";
  if (entry.toolSurface === "browser") return "browser";
  if (entry.toolSurface === "computer") return "computer";
  const name = toolName(entry);
  if (name) {
    if (isJavaScriptReplTool(name)) return "coding";
    const short =
      name
        .toLowerCase()
        .split(/__|[./]/)
        .at(-1) ?? "";
    for (const [activity, pattern] of TOOL_PATTERNS) if (pattern.test(short)) return activity;
  }
  const action = toolGroupAction(entry);
  if (action === "command") return commandActivity(entry.command ?? "");
  if (action !== "other" && action !== "update") return ACTION_ACTIVITY[action];
  return entry.itemType ? ITEM_ACTIVITY[entry.itemType] : ACTION_ACTIVITY[action];
}

/** Whether an entry's own step is running now. A finished step keeps its picture, but still. */
export function toolIsMoving(entry: WorkLogPresentationEntry): boolean {
  return (
    (entry.toolLifecycleStatus === undefined || entry.toolLifecycleStatus === "inProgress") &&
    !STILL_ACTIVITIES.has(toolActivity(entry))
  );
}
