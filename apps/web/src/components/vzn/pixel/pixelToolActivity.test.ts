import { WorktreeSetupStageId } from "@t3tools/contracts";
import type { WorkLogPresentationEntry } from "@t3tools/client-runtime/work-log/presentation";
import { describe, expect, it } from "vite-plus/test";

import type { LiveVerb } from "../liveStatus";
import { PIXEL_ACTIVITIES } from "./pixelActivities";
import {
  ACTION_ACTIVITY,
  COMMAND_ACTIVITY,
  ITEM_ACTIVITY,
  SETUP_STAGE_ACTIVITY,
  toolActivity,
  VERB_ACTIVITY,
} from "./pixelToolActivity";

const entry = (fields: Record<string, unknown>) =>
  ({ id: "e", label: "Tool", tone: "tool", ...fields }) as unknown as WorkLogPresentationEntry;
const command = (text: string) =>
  toolActivity(entry({ itemType: "command_execution", command: text, label: "Command" }));
const tool = (toolName: string) =>
  toolActivity(
    entry({
      itemType: "dynamic_tool",
      toolTitle: toolName,
      structuredPayload: { type: "dynamic_tool", toolName, input: {} },
    }),
  );

describe("toolActivity", () => {
  it("maps every tool kind to a known activity", () => {
    for (const map of [
      ACTION_ACTIVITY,
      ITEM_ACTIVITY,
      COMMAND_ACTIVITY,
      VERB_ACTIVITY,
      SETUP_STAGE_ACTIVITY,
    ])
      for (const activity of Object.values(map)) expect(PIXEL_ACTIVITIES).toHaveProperty(activity);
    for (const stage of WorktreeSetupStageId.literals)
      expect(SETUP_STAGE_ACTIVITY).toHaveProperty(stage);
  });

  it.each([
    ["pnpm test", "testing"],
    ["pnpm install", "installing"],
    ["git commit -m 'x'", "committing"],
    ["git push", "pushing"],
    ["git merge main", "merging"],
    ["gh pr merge 4", "merging"],
    ["gh pr view 4", "pullRequest"],
    ["git diff", "comparing"],
    ["git fetch origin", "downloading"],
    ["rg needle src", "searching"],
    ["ls -la", "exploring"],
    ["rm -rf dist", "cleaning"],
    ["pnpm run build", "building"],
    ["node script.mjs", "running"],
    ["", "running"],
    ["curl -X POST https://x.dev", "connecting"],
    ["echo 'x; git merge main'", "running"],
    ['echo "x; git push"', "running"],
    ["/bin/zsh -lc 'pnpm test'", "testing"],
    ["echo 'git merge later'", "running"],
  ])("a command %j is %s", (text, activity) => {
    expect(command(text)).toBe(activity);
  });

  it.each([
    ["mcp__t3-code__delegate_task", "delegating"],
    ["mcp__t3-code__memory_suggest", "remembering"],
    ["mcp__t3-code__pull_request_merge", "merging"],
    ["TodoWrite", "planning"],
    ["something_unknown", "tool"],
    ["memory_search", "searching"],
    ["pull_request_comment", "pullRequest"],
    ["get_settings", "tool"],
    ["thread_wait", "waiting"],
  ])("the tool %s is %s", (name, activity) => {
    expect(tool(name)).toBe(activity);
  });

  it("gives every crew verb a picture that is true of all the work it covers", () => {
    const pictures = (verb: LiveVerb): ReadonlyArray<string> =>
      PIXEL_ACTIVITIES[VERB_ACTIVITY[verb]].animations;
    // `running` is any tool, and `researching` includes searching local files.
    expect(pictures("running")).toEqual(["gear"]);
    expect(pictures("researching")).toEqual(["magnifier"]);
    expect(pictures("writing")).toEqual(["typing"]);
  });

  it("falls back to the thinking pool when nothing is known", () => {
    expect(toolActivity(entry({ itemType: "reasoning", tone: "thinking" }))).toBe("thinking");
    expect(toolActivity(entry({ tone: "info" }))).toBe("thinking");
  });
});
