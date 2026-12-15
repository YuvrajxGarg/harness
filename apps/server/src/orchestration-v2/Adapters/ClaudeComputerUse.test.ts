import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { assert, describe, it } from "@effect/vitest";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { claudeRuntimeQueryPolicyForRuntimePolicy } from "./ClaudeAdapterV2.ts";
import {
  claudeComputerUse,
  computerUseAllowedInPermissionMode,
  computerUseServerConfig,
} from "./ClaudeComputerUse.ts";

const COMPUTER = "mcp__vzn-computer__computer";
const APPS = "mcp__vzn-computer__apps";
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
    otherTool: async (id: string) =>
      JSON.stringify(await anyTool(preInput(id, "Bash", { command: "ls" }), id, options)),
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
const ALLOW = '"permissionDecision":"allow"';
const NO_DECISION = "{}";
const STOP = '"continue":false';

describe("Claude computer use approval", () => {
  it("still asks before the first click after a look", async () => {
    const hooks = session();
    assert.equal(await hooks.before("shot", LOOK), NO_DECISION);
    await hooks.ran("shot", LOOK);
    assert.include(await hooks.before("click", CLICK), ASK);
  });

  it("asks before opening an app but not before listing windows", async () => {
    const hooks = session();
    assert.equal(await hooks.before("list", { action: "list" }, APPS), NO_DECISION);
    assert.include(await hooks.before("open", { action: "open", name: "Notes" }, APPS), ASK);
  });

  it("runs later steps without asking once the user approved one", async () => {
    const hooks = session();
    assert.include(await hooks.before("click-1", CLICK), ASK);
    await hooks.ran("click-1", CLICK);
    assert.include(await hooks.before("click-2", CLICK), ALLOW);
    assert.include(await hooks.before("shot", LOOK), ALLOW);
  });

  it("never asks in full access", async () => {
    const hooks = session({ at: 0 }, "bypassPermissions");
    assert.equal(await hooks.before("click-1", CLICK), NO_DECISION);
    assert.equal(await hooks.before("open", { action: "open", name: "Notes" }, APPS), NO_DECISION);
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

  it("does not allow anything before the user approved an action", async () => {
    const hooks = session();
    for (const answer of [await hooks.before("shot", LOOK), await hooks.before("click", CLICK)]) {
      assert.notInclude(answer, '"allow"');
    }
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

  it("is absent when the build lacks the server", () => {
    assert.isUndefined(
      computerUseServerConfig(process.execPath, "file:///app/dist/bin.mjs", () => false),
    );
  });
});
