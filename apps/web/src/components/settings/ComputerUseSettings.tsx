import { T, useGT } from "gt-react";

import { getDesktopSnapShotBridge } from "../../lib/desktopSnapShot";
import { MacAccessibilityIcon, MacScreenRecordingIcon } from "../Icons";
import { PermissionChecklist } from "../permissions/PermissionChecklist";
import { usePermissionStatus } from "../permissions/usePermissionStatus";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const NO_PERMISSIONS = { screenRecording: false, accessibility: false };

/** macOS asks VZN, the app that starts the agents, for both permissions. */
function MacPermissions() {
  const gt = useGT();
  const bridge = getDesktopSnapShotBridge();
  const permissions = usePermissionStatus(async () => {
    const state = await bridge?.getSnapShotState();
    if (!state?.macPermissions) throw new Error(gt("Permission status unavailable"));
    return state.macPermissions;
  }, NO_PERMISSIONS);
  if (!bridge) return null;
  return (
    <div className="grid gap-2 px-3 py-3 sm:px-4">
      <p className="text-muted-foreground text-xs">
        <T>
          macOS needs both before an agent can see the screen and click. Allow opens System
          Settings: switch VZN on there, then come back.
        </T>
      </p>
      <PermissionChecklist
        permissions={[
          {
            id: "screenRecording",
            icon: <MacScreenRecordingIcon className="size-8 shrink-0 drop-shadow-sm" />,
            title: gt("Screen Recording"),
            description: gt("Lets agents take screenshots to see what is on screen."),
            granted: permissions.status.screenRecording,
            onAllow: () => void bridge.setupSnapShot("allow-screen-recording"),
          },
          {
            id: "accessibility",
            icon: <MacAccessibilityIcon className="size-8 shrink-0 drop-shadow-sm" />,
            title: gt("Accessibility"),
            description: gt("Lets agents move the mouse, click and type."),
            granted: permissions.status.accessibility,
            onAllow: () => void bridge.setupSnapShot("allow-accessibility"),
          },
        ]}
      />
    </div>
  );
}

export function ComputerUseSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const isMacDesktop =
    getDesktopSnapShotBridge() !== undefined && /Mac/i.test(globalThis.navigator?.platform ?? "");
  return (
    <SettingsSection id="computer-use" title={gt("Computer use")}>
      <SettingsRow
        serverScoped
        settingKeys={["enableAgentComputerUse"]}
        {...setting("agent-computer-use")}
        description={gt(
          "Claude can use this computer's apps for you: in the background with scripts where it can, and with the mouse and keyboard where it must. The screen edge glows while it drives; move the mouse or press Stop to take over. Each chat asks before its first click, and Claude stops to ask before paying, sending or deleting anything. Applies when an agent session next starts.",
        )}
        control={
          <ScopedSwitch
            settingKeys={["enableAgentComputerUse"]}
            checked={settings.enableAgentComputerUse}
            onCheckedChange={(checked) =>
              updateSettings({ enableAgentComputerUse: Boolean(checked) })
            }
            aria-label={gt("Computer use")}
          />
        }
      />
      {settings.enableAgentComputerUse && isMacDesktop ? <MacPermissions /> : null}
    </SettingsSection>
  );
}
