import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { providerInstanceEntriesFor } from "../../providerInstances";
import { availableModelSelection, recommendedOrchestratorMode } from "./orchestratorMode.logic";

const effort = {
  optionDescriptors: [
    {
      id: "effort",
      label: "Effort",
      type: "select" as const,
      options: ["low", "medium", "high", "xhigh"].map((id) => ({ id, label: id })),
    },
  ],
};

function provider(driver: string, models: ReadonlyArray<string>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: effort })),
    slashCommands: [],
    skills: [],
  };
}

const entries = (providers: ReadonlyArray<ServerProvider>) =>
  providerInstanceEntriesFor(providers, DEFAULT_UNIFIED_SETTINGS, null);

describe("recommendedOrchestratorMode", () => {
  it("plans on Opus, builds on Sonnet and searches on Haiku", () => {
    const claude = ProviderInstanceId.make("claudeAgent");
    const patch = recommendedOrchestratorMode(
      entries([
        provider("codex", ["gpt-5.6"]),
        provider("claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]),
      ]),
    );
    expect(patch).toEqual({
      orchestratorCoordinatorModel: {
        instanceId: claude,
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "high" }],
      },
      orchestratorDesignModel: {
        instanceId: claude,
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "xhigh" }],
      },
      orchestratorResearchModel: {
        instanceId: claude,
        model: "claude-sonnet-5-5",
        options: [{ id: "effort", value: "medium" }],
      },
      orchestratorImplementationModel: {
        instanceId: claude,
        model: "claude-sonnet-5-5",
        options: [{ id: "effort", value: "high" }],
      },
      orchestratorTestModel: {
        instanceId: claude,
        model: "claude-sonnet-5-5",
        options: [{ id: "effort", value: "medium" }],
      },
      orchestratorReviewModel: {
        instanceId: claude,
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "medium" }],
      },
      orchestratorGeneralModel: null,
      orchestratorSearchModel: {
        instanceId: claude,
        model: "claude-haiku-5-5",
        options: [{ id: "effort", value: "low" }],
      },
    });
  });

  it("offers nothing without Claude, and leaves a role off when its model is missing", () => {
    expect(recommendedOrchestratorMode(entries([provider("codex", ["gpt-5.6"])]))).toBeNull();
    const patch = recommendedOrchestratorMode(
      entries([provider("claudeAgent", ["claude-opus-5-5"])]),
    );
    expect(patch?.orchestratorCoordinatorModel?.model).toBe("claude-opus-5-5");
    expect(patch?.orchestratorImplementationModel).toBeNull();
  });
});

describe("availableModelSelection", () => {
  it("drops a pick whose model or agent is gone, or whose agent is off for the project", () => {
    const claude = ProviderInstanceId.make("claudeAgent");
    const listed = entries([provider("claudeAgent", ["claude-opus-5-5"])]);
    const pick = { instanceId: claude, model: "claude-opus-5-5" };
    expect(availableModelSelection(pick, listed)).toEqual(pick);
    expect(availableModelSelection(null, listed)).toBeNull();
    expect(availableModelSelection({ ...pick, model: "claude-retired-1" }, listed)).toBeNull();
    expect(availableModelSelection(pick, entries([provider("codex", ["gpt-5.6"])]))).toBeNull();
    const projectId = ProjectId.make("project:off");
    const off = providerInstanceEntriesFor(
      [provider("claudeAgent", ["claude-opus-5-5"])],
      {
        ...DEFAULT_UNIFIED_SETTINGS,
        projectSettingsOverrides: {
          [projectId]: { providerInstances: { [claude]: { enabled: false } } },
        },
      },
      projectId,
    );
    expect(availableModelSelection(pick, off)).toBeNull();
  });
});
