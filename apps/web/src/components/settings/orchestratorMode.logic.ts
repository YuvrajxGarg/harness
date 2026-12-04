import {
  ORCHESTRATOR_ROLE_MODEL_SETTINGS,
  type ModelSelection,
  type OrchestratorModelRole,
  type ServerProviderModel,
} from "@t3tools/contracts";

import type { ProviderInstanceEntry } from "../../providerInstances";

type RolePick = { readonly family: RegExp; readonly effort: string } | null;

/** Deep thinking where plans and reviews are made, the mid model where code is written. */
const RECOMMENDED_CLAUDE_PICKS: Record<OrchestratorModelRole, RolePick> = {
  coordinator: { family: /opus/i, effort: "high" },
  design: { family: /opus/i, effort: "xhigh" },
  research: { family: /sonnet/i, effort: "medium" },
  implementation: { family: /sonnet/i, effort: "high" },
  test: { family: /sonnet/i, effort: "medium" },
  review: { family: /opus/i, effort: "medium" },
  general: null,
  search: { family: /haiku/i, effort: "low" },
};

export type OrchestratorModePatch = {
  -readonly [
    K in (typeof ORCHESTRATOR_ROLE_MODEL_SETTINGS)[OrchestratorModelRole]
  ]?: ModelSelection | null;
};

function pickModel(models: ReadonlyArray<ServerProviderModel>, family: RegExp) {
  return models.find((model) => !model.isLegacy && family.test(model.slug));
}

function effortOption(model: ServerProviderModel, effort: string) {
  const descriptor = model.capabilities?.optionDescriptors?.find(
    (candidate) => candidate.id === "effort",
  );
  return descriptor?.type === "select" && descriptor.options.some((option) => option.id === effort)
    ? [{ id: "effort", value: effort }]
    : undefined;
}

/** The recommended Claude setup for every role, or null when no Claude agent can run it. */
export function recommendedOrchestratorMode(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): OrchestratorModePatch | null {
  const claude = entries.find(
    (entry) => entry.driverKind === "claudeAgent" && entry.enabled && entry.isAvailable,
  );
  if (claude === undefined) return null;
  const patch: OrchestratorModePatch = {};
  for (const role of Object.keys(RECOMMENDED_CLAUDE_PICKS) as OrchestratorModelRole[]) {
    const pick = RECOMMENDED_CLAUDE_PICKS[role];
    const model = pick === null ? undefined : pickModel(claude.models, pick.family);
    const options =
      pick === null || model === undefined ? undefined : effortOption(model, pick.effort);
    patch[ORCHESTRATOR_ROLE_MODEL_SETTINGS[role]] =
      model === undefined
        ? null
        : {
            instanceId: claude.instanceId,
            model: model.slug,
            ...(options === undefined ? {} : { options }),
          };
  }
  return patch;
}

/** A saved pick still runs only while its agent is on and available here and lists the model. */
export function availableModelSelection(
  selection: ModelSelection | null,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ModelSelection | null {
  if (selection === null) return null;
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  return entry !== undefined &&
    entry.enabled &&
    entry.isAvailable &&
    entry.models.some((model) => model.slug === selection.model)
    ? selection
    : null;
}
