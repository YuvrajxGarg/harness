import {
  ORCHESTRATOR_ROLE_MODEL_SETTINGS,
  type OrchestratorModelRole,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { msg, T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { recommendedOrchestratorMode } from "./orchestratorMode.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { type SettingsSearchItemId, useSearchableSetting } from "./settingsSearch";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const ROLE_ROWS: ReadonlyArray<{
  readonly role: OrchestratorModelRole;
  readonly id: SettingsSearchItemId;
  readonly description: string;
}> = [
  {
    role: "coordinator",
    id: "orchestrator-coordinator-model",
    description: msg(
      "A new Space main chat, which plans and hands out work. Off uses the lead agent's model.",
    ),
  },
  {
    role: "design",
    id: "orchestrator-design-model",
    description: msg("Threads that plan or design before anyone builds."),
  },
  {
    role: "research",
    id: "orchestrator-research-model",
    description: msg("Threads that look into a question and report back."),
  },
  {
    role: "implementation",
    id: "orchestrator-implementation-model",
    description: msg("Threads that write the code."),
  },
  {
    role: "test",
    id: "orchestrator-test-model",
    description: msg("Threads that write or run tests."),
  },
  {
    role: "review",
    id: "orchestrator-review-model",
    description: msg("Threads that review work before it ships."),
  },
  {
    role: "general",
    id: "orchestrator-general-model",
    description: msg("Threads started without a role."),
  },
  {
    role: "search",
    id: "orchestrator-search-model",
    description: msg(
      "Claude's read-only code search helper inside every thread. Off keeps Claude's own choice.",
    ),
  },
];

export function OrchestratorModeSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { environment, connectedEnvironments, target } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const providersByEnvironment = useEnvironmentProviders();
  const providers =
    (environmentId === null ? undefined : providersByEnvironment.get(environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, target?.projectId ?? null);
  const usableEntries = entries.filter((entry) => entry.enabled && entry.isAvailable);
  const recommended = recommendedOrchestratorMode(entries);
  const disabledReason = useScopedModelDisabledReason(settings, entries);
  const mixed = useScopedSettingsMixed(Object.values(ORCHESTRATOR_ROLE_MODEL_SETTINGS));
  const hasServerTargets = connectedEnvironments.length > 0;
  const isSet = Object.values(ORCHESTRATOR_ROLE_MODEL_SETTINGS).some(
    (key) => settings[key] !== null,
  );

  return (
    <SettingsSection id="orchestrator-mode-section" title={gt("Orchestrator mode")}>
      <SettingsRow
        serverScoped
        settingKeys={Object.values(ORCHESTRATOR_ROLE_MODEL_SETTINGS)}
        mixed={mixed}
        {...setting("orchestrator-mode")}
        description={gt(
          "Pick the model and effort for each kind of work a Space hands out. A model the main chat or a crew agent names still wins. Off inherits the main chat's model.",
        )}
        resetAction={
          hasServerTargets && isSet ? (
            <SettingResetButton
              ariaLabel={gt("Turn off every orchestrator model")}
              onClick={() =>
                updateSettings(
                  Object.fromEntries(
                    Object.values(ORCHESTRATOR_ROLE_MODEL_SETTINGS).map((key) => [key, null]),
                  ),
                )
              }
            />
          ) : null
        }
        control={
          !hasServerTargets ? (
            <span className="text-sm text-muted-foreground">
              <T>Connect an environment to choose its orchestrator models.</T>
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={recommended === null}
              title={
                recommended === null
                  ? gt("Set up Claude to use the recommended models.")
                  : undefined
              }
              onClick={() => {
                if (recommended !== null) updateSettings(recommended);
              }}
            >
              <T>Use recommended</T>
            </Button>
          )
        }
      />
      {ROLE_ROWS.map(({ role, id, description }) => {
        const key = ORCHESTRATOR_ROLE_MODEL_SETTINGS[role];
        // The search helper is Claude's own, so only a Claude agent can run it.
        const roleEntries =
          role === "search"
            ? entries.filter((entry) => entry.driverKind === "claudeAgent")
            : entries;
        const firstUsable = usableEntries.find((entry) =>
          role === "search" ? entry.driverKind === "claudeAgent" : true,
        );
        return (
          <OrchestratorRoleRow
            key={role}
            settingKey={key}
            row={setting(id)}
            description={m(description)}
            environmentId={environmentId}
            hasServerTargets={hasServerTargets}
            entries={roleEntries}
            firstUsable={firstUsable}
            disabledReason={disabledReason}
            getModelOptions={(instanceId, model) =>
              getCustomModelOptionsByInstance(settings, providers, instanceId, model)
            }
          />
        );
      })}
    </SettingsSection>
  );
}

function OrchestratorRoleRow({
  settingKey,
  row,
  description,
  environmentId,
  hasServerTargets,
  entries,
  firstUsable,
  disabledReason,
  getModelOptions,
}: {
  readonly settingKey: (typeof ORCHESTRATOR_ROLE_MODEL_SETTINGS)[OrchestratorModelRole];
  readonly row: ReturnType<ReturnType<typeof useSearchableSetting>>;
  readonly description: ReactNode;
  readonly environmentId: Parameters<typeof ProviderModelPicker>[0]["environmentId"];
  readonly hasServerTargets: boolean;
  readonly entries: ReturnType<typeof providerInstanceEntriesFor>;
  readonly firstUsable: ReturnType<typeof providerInstanceEntriesFor>[number] | undefined;
  readonly disabledReason: ReturnType<typeof useScopedModelDisabledReason>;
  readonly getModelOptions: (
    instanceId: ProviderInstanceId,
    model: string,
  ) => ReturnType<typeof getCustomModelOptionsByInstance>;
}) {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed([settingKey]);
  const selection = settings[settingKey];
  const entry = selection
    ? entries.find((candidate) => candidate.instanceId === selection.instanceId)
    : undefined;
  const save = (instanceId: ProviderInstanceId, model: string) => {
    updateSettings({ [settingKey]: createModelSelection(instanceId, model) });
  };

  return (
    <SettingsRow
      serverScoped
      settingKeys={[settingKey]}
      mixed={mixed}
      {...row}
      description={description}
      resetAction={
        hasServerTargets && selection !== null ? (
          <SettingResetButton
            ariaLabel={gt("Turn off {title}", { title: row.title })}
            onClick={() => updateSettings({ [settingKey]: null })}
          />
        ) : null
      }
      control={
        !hasServerTargets ? null : selection === null && !mixed ? (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {gt("Off", { $context: "setting value" })}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={firstUsable === undefined || firstUsable.models[0] === undefined}
              onClick={() => {
                const model = firstUsable?.models[0];
                if (firstUsable !== undefined && model !== undefined) {
                  save(firstUsable.instanceId, model.slug);
                }
              }}
            >
              {gt("Choose", { $context: "button, picks a model for this setting" })}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={
                selection?.instanceId ?? firstUsable?.instanceId ?? ("" as ProviderInstanceId)
              }
              model={selection?.model ?? ""}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={getModelOptions(
                selection?.instanceId ?? firstUsable?.instanceId ?? ("" as ProviderInstanceId),
                selection?.model ?? "",
              )}
              isComposerOwned={false}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerAriaLabel={row.title}
              {...(mixed ? { triggerLabel: gt("Mixed") } : {})}
              getModelDisabledReason={disabledReason}
              onInstanceModelChange={(instanceId, model) => {
                const reason = disabledReason(instanceId, model);
                if (reason) {
                  toastManager.add({
                    type: "error",
                    title: gt("Model not saved"),
                    description: reason,
                  });
                  return;
                }
                save(instanceId, model);
              }}
            />
            {selection && entry ? (
              <TraitsPicker
                provider={entry.driverKind}
                models={entry.models}
                model={selection.model}
                modelOptions={selection.options ?? []}
                allowPromptInjectedEffort={false}
                includePlanAgent={selectsPlanAgent(selection.options)}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(options) =>
                  updateSettings({
                    [settingKey]: createModelSelection(
                      selection.instanceId,
                      selection.model,
                      options,
                    ),
                  })
                }
              />
            ) : null}
          </div>
        )
      }
    />
  );
}
