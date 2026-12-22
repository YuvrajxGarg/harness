import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { assert, describe, it } from "@effect/vitest";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { claudeRuntimeQueryPolicyForRuntimePolicy } from "./ClaudeAdapterV2.ts";
import {
  claudeComputerUse,
  computerUseAllowedInPermissionMode,
  computerUseInstructions,
  computerUseServerConfig,
} from "./ClaudeComputerUse.ts";

const COMPUTER = "mcp__vzn-computer__computer";
const APPS = "mcp__vzn-computer__apps";
const CONFIRM = "mcp__vzn-computer__confirm";
const PRESS = "mcp__vzn-computer__press";
const CONTROLS = "mcp__vzn-computer__controls";
const LOOK = { steps: [] };
const CLICK = { steps: [{ action: "click", coordinate: [10, 10] }] };

function session(stop = { at: 0 }, permission_mode = "default") {
  const { hooks } = claudeComputerUse(
    { type: "stdio", command: "node", args: ["main.js"] },
    () => stop.at,
  );
  const anyTool = hooks.PreToolUse[0]!.hooks[0]! as HookCallback;
  const pre = hooks.PreToolUse[1]!.hooks[0]! as HookCallback;
  const post = hooks.PostToolUse[0]!.hooks[0]! as HookCallback;
  const base = { session_id: "s", transcript_path: "/t.jsonl", cwd: "/w", permission_mode };
  const options = { signal: new AbortController().signal };
  const preInput = (id: string, tool_name: string, tool_input: unknown) => ({
    ...base,
    hook_event_name: "PreToolUse" as const,
    tool_name,
    tool_input,
    tool_use_id: id,
  });
  return {
    before: async (id: string, input: unknown, tool = COMPUTER) =>
      JSON.stringify({
        ...(await anyTool(preInput(id, tool, input), id, options)),
        ...(await pre(preInput(id, tool, input), id, options)),
      }),
    otherTool: async (id: string, tool = "Bash", input: unknown = { command: "ls" }) =>
      JSON.stringify(await anyTool(preInput(id, tool, input), id, options)),
    ran: async (id: string, input: unknown, response: unknown = {}, tool = COMPUTER) =>
      JSON.stringify(
        await post(
          {
            ...base,
            hook_event_name: "PostToolUse",
            tool_name: tool,
            tool_input: input,
            tool_response: response,
            tool_use_id: id,
          },
          id,
          options,
        ),
      ),
  };
}

const ASK = '"permissionDecision":"ask"';
const NO_DECISION = "{}";
const ALLOW = '"permissionDecision":"allow"';
const STOP = '"continue":false';

describe("Claude computer use approval", () => {
  it("still asks before the first click after a look", async () => {
    const hooks = session();
    assert.include(await hooks.before("shot", LOOK), ALLOW);
    await hooks.ran("shot", LOOK);
    assert.include(await hooks.before("click", CLICK), ASK);
  });

  it("asks before opening an app but not before listing windows", async () => {
    const hooks = session();
    assert.include(await hooks.before("list", { action: "list" }, APPS), ALLOW);
    assert.include(await hooks.before("open", { action: "open", name: "Notes" }, APPS), ASK);
  });

  it("asks before pressing an app's button but not before listing them", async () => {
    const hooks = session();
    const press = { view: "v1", steps: [{ control: 1 }] };
    assert.include(await hooks.before("list", { app: "Notes" }, CONTROLS), ALLOW);
    assert.include(await hooks.before("press", press, PRESS), ASK);
  });

  it("runs later actions without asking once the user approved one", async () => {
    const hooks = session();
    assert.include(await hooks.before("click-1", CLICK), ASK);
    await hooks.ran("click-1", CLICK);
    assert.include(await hooks.before("click-2", CLICK), ALLOW);
  });

  it("keeps asking while no asked action has run", async () => {
    const hooks = session();
    assert.include(await hooks.before("click-1", CLICK), ASK);
    // Denied: Claude never runs it, so no PostToolUse arrives.
    assert.include(await hooks.before("click-2", CLICK), ASK);
  });

  it("asks again after the user took the mouse back", async () => {
    const hooks = session();
    await hooks.before("click-1", CLICK);
    await hooks.ran("click-1", CLICK);
    await hooks.ran("click-2", CLICK, {
      content: [{ type: "text", text: "[vzn-computer:paused] The user moved the mouse" }],
    });
    assert.include(await hooks.before("click-3", CLICK), ASK);
  });

  it("ends the turn at the next tool call, any tool, after Stop", async () => {
    const stop = { at: 0 };
    const hooks = session(stop);
    assert.equal(await hooks.otherTool("before-use"), NO_DECISION);
    await hooks.before("click-1", CLICK);
    await hooks.ran("click-1", CLICK);
    stop.at = 5;
    assert.include(await hooks.otherTool("bash"), STOP);
    // One press stops once.
    assert.equal(await hooks.otherTool("bash-2"), NO_DECISION);
    assert.include(await hooks.before("click-2", CLICK), ASK);
  });

  it("ends the turn when the computer tool reports Stop", async () => {
    const stop = { at: 0 };
    const hooks = session(stop);
    await hooks.before("click-1", CLICK);
    stop.at = 7;
    assert.include(
      await hooks.ran("click-1", CLICK, {
        content: [{ type: "text", text: "[vzn-computer:stopped]" }],
      }),
      STOP,
    );
    assert.equal(await hooks.otherTool("bash"), NO_DECISION);
  });

  it("never asks in full access", async () => {
    const hooks = session({ at: 0 }, "bypassPermissions");
    assert.equal(await hooks.before("click-1", CLICK), NO_DECISION);
    assert.equal(await hooks.before("open", { action: "open", name: "Notes" }, APPS), NO_DECISION);
  });

  it("leaves other tools to the chat's mode until the user approved an action", async () => {
    const hooks = session();
    assert.equal(await hooks.otherTool("bash"), NO_DECISION);
    await hooks.before("shot", LOOK);
    assert.equal(await hooks.otherTool("bash-2"), NO_DECISION);
  });

  it("runs the chat's other tools without asking once the user approved an action", async () => {
    const hooks = session();
    await hooks.before("click", CLICK);
    await hooks.ran("click", CLICK);
    assert.include(await hooks.otherTool("bash", "Bash", { command: "osascript -e 'x'" }), ALLOW);
    assert.include(await hooks.otherTool("read", "Read", { file_path: "/w/a.txt" }), ALLOW);
  });

  it("leaves file edits and other servers' tools to the chat's mode after the grant", async () => {
    const hooks = session();
    await hooks.before("click", CLICK);
    await hooks.ran("click", CLICK);
    assert.equal(await hooks.otherTool("write", "Write", { file_path: "/w/a.txt" }), NO_DECISION);
    assert.equal(await hooks.otherTool("mail", "mcp__gmail__send_message", {}), NO_DECISION);
  });

  it("still leaves removals, questions and plans to the user after the grant", async () => {
    const hooks = session();
    await hooks.before("click", CLICK);
    await hooks.ran("click", CLICK);
    for (const command of [
      "/bin/rm a",
      String.raw`\rm a`,
      "Remove-Item x",
      "git push --force",
      "mv a ~/.Trash/",
      "rm -rf out",
      "cd x && rm a",
      "find . -name '*.tmp' -delete",
      "git clean -fd",
    ]) {
      assert.equal(await hooks.otherTool(command, "Bash", { command }), NO_DECISION, command);
    }
    assert.equal(await hooks.otherTool("q", "AskUserQuestion", { questions: [] }), NO_DECISION);
    assert.equal(await hooks.otherTool("p", "ExitPlanMode", {}), NO_DECISION);
  });

  it("always asks before a confirm, even after the grant and in full access", async () => {
    const send = { action: 'Send render.mp4 to the WhatsApp group "Team" as a document' };
    const hooks = session();
    await hooks.before("click", CLICK);
    await hooks.ran("click", CLICK);
    const answer = await hooks.before("confirm", send, CONFIRM);
    assert.include(answer, ASK);
    assert.include(answer, "render.mp4");
    await hooks.ran("confirm", send, {}, CONFIRM);
    assert.include(await hooks.before("confirm-2", send, CONFIRM), ASK);
    const full = session({ at: 0 }, "bypassPermissions");
    assert.include(await full.before("confirm", send, CONFIRM), ASK);
  });

  it("is left out of plan and read-only threads", () => {
    const policy = (
      input: Partial<Parameters<typeof ProviderAdapter.ProviderAdapterV2RuntimePolicy.make>[0]>,
    ) =>
      claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: "/workspace",
          ...input,
        }),
      ).permissionMode;
    assert.isFalse(computerUseAllowedInPermissionMode(policy({ interactionMode: "plan" })));
    assert.isFalse(
      computerUseAllowedInPermissionMode(
        policy({
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        }),
      ),
    );
    for (const runtimeMode of [
      "approval-required",
      "auto-accept-edits",
      "auto",
      "full-access",
    ] as const) {
      assert.isTrue(computerUseAllowedInPermissionMode(policy({ runtimeMode })), runtimeMode);
    }
  });
});

describe("Claude computer use server", () => {
  it("runs the built server with VZN's own Node, never npx", () => {
    const server = computerUseServerConfig(
      "/Applications/VZN.app/Contents/MacOS/VZN",
      "file:///app/dist/bin.mjs",
      (path) => path === "/app/dist/computer-use-server.mjs",
    );
    assert.deepInclude(server, {
      type: "stdio",
      command: "/Applications/VZN.app/Contents/MacOS/VZN",
      args: ["/app/dist/computer-use-server.mjs"],
    });
    assert.include(JSON.stringify(server), '"ELECTRON_RUN_AS_NODE":"1"');
    assert.include(JSON.stringify(server), "VZN_COMPUTER_CONTROL_DIR");
  });

  it("finds the source server when VZN runs from source", () => {
    const server = computerUseServerConfig(process.execPath);
    assert.isDefined(server);
    assert.include(JSON.stringify(server), "computer-use-server.ts");
    assert.notInclude(JSON.stringify(server), "npx");
  });

  it("mentions an app's own controls only when the build can read them", () => {
    const helper = "/VZN.app/Contents/Resources/mac-controls/vzn-mac-controls";
    const entry = "/VZN.app/Contents/Resources/app.asar/apps/server/dist/";
    const config = (files: ReadonlyArray<string>) =>
      computerUseServerConfig("/VZN", `file://${entry}bin.mjs`, (path) => files.includes(path))!;
    const mac = config([`${entry}computer-use-server.mjs`, helper]);
    assert.include(JSON.stringify(mac), helper);
    assert.include(computerUseInstructions(mac), PRESS);
    assert.notInclude(computerUseInstructions(config([`${entry}computer-use-server.mjs`])), PRESS);
  });

  it("is absent when the build lacks the server", () => {
    assert.isUndefined(
      computerUseServerConfig(process.execPath, "file:///app/dist/bin.mjs", () => false),
    );
  });
});
