import { assert, describe, it } from "@effect/vitest";

import { LEAD_CARD_FIELDS, LEAD_CARD_LIMITS } from "@t3tools/shared/leadCards";
import { LEAD_CARD_FENCE, readLeadReply } from "@t3tools/shared/leadReader";

import {
  CARD_INSTRUCTIONS,
  DELEGATE_CHOICES_FENCE,
  DELEGATED_CHILD_RESULT_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3CodeOrchestrationSections,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("delegated child result instructions", () => {
  it("ask for a brief result with the outcome first and details kept out", () => {
    for (const rule of [
      "at most 8 short plain-text lines",
      "Line 1: the outcome in one sentence.",
      "PR, head SHA, test status",
      "needs a decision",
      "never paste them into the result",
      "The PR last-line rule still applies.",
    ]) {
      assert.include(DELEGATED_CHILD_RESULT_INSTRUCTIONS, rule);
    }
  });

  it("describe the choices block the parent renders as buttons", () => {
    assert.equal(DELEGATE_CHOICES_FENCE, "vzn-choices");
    assert.include(DELEGATED_CHILD_RESULT_INSTRUCTIONS, "`vzn-choices`");
    assert.include(DELEGATED_CHILD_RESULT_INSTRUCTIONS, '"options":[{"label":"…"}]');
    assert.notInclude(DELEGATED_CHILD_RESULT_INSTRUCTIONS, 'reply"');
    assert.include(DELEGATED_CHILD_RESULT_INSTRUCTIONS, "2 to 4 options");
  });

  it("reach every provider's orchestration text and fit Codex's entry cap", () => {
    for (const nativeSubagents of [true, false]) {
      assert.include(
        t3CodeOrchestrationSections(nativeSubagents),
        DELEGATED_CHILD_RESULT_INSTRUCTIONS,
      );
    }
    assert.include(T3_CODE_ORCHESTRATION_INSTRUCTIONS, DELEGATED_CHILD_RESULT_INSTRUCTIONS);
    assert.isBelow(new TextEncoder().encode(DELEGATED_CHILD_RESULT_INSTRUCTIONS).length, 4000);
  });
});

describe("card instructions", () => {
  const rules = CARD_INSTRUCTIONS.split("\n").filter((line) => line.startsWith("- "));
  const examples = rules.map((rule) => ({
    rule,
    json: rule.slice(rule.indexOf("{"), rule.lastIndexOf("}") + 1),
  }));

  it("show one example of every card, and the reader takes each as it is", () => {
    const types = examples.map(({ json }) => (JSON.parse(json) as { type: string }).type);
    assert.sameMembers(types, Object.keys(LEAD_CARD_FIELDS));
    for (const { json } of examples) {
      // "a|b|c" in an example stands for one of them.
      const written = json.replace(/"(\w+)(?:\|\w+)+"/g, '"$1"');
      const reply = readLeadReply(`\`\`\`${LEAD_CARD_FENCE}\n${written}\n\`\`\``);
      assert.deepEqual(reply.issues, [], json);
      assert.equal(reply.parts[0]?.kind, "card", json);
    }
  });

  it("state every limit the reader enforces", () => {
    for (const { rule, json } of examples) {
      const { type } = JSON.parse(json) as { type: keyof typeof LEAD_CARD_LIMITS };
      for (const [name, most] of Object.entries(LEAD_CARD_LIMITS[type])) {
        assert.include(rule, `${name} ${most}`);
      }
    }
    assert.include(CARD_INSTRUCTIONS, `at most ${LEAD_CARD_LIMITS.cardsPerReply} a reply`);
  });

  it("reach every provider and fit Codex's entry cap", () => {
    assert.include(CARD_INSTRUCTIONS, "- status, progress or news");
    for (const nativeSubagents of [true, false]) {
      assert.include(t3CodeOrchestrationSections(nativeSubagents), CARD_INSTRUCTIONS);
    }
    assert.isBelow(new TextEncoder().encode(CARD_INSTRUCTIONS).length, 4000);
  });
});

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of ["`device_list`", "`device_open`", "`agent-device`", "ssh", "`hostId`"]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__device_list,mcp__t3-code__device_open,mcp__t3-code__device_screenshot,mcp__t3-code__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session unless the user explicitly asked; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## VZN devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## VZN devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## VZN devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
