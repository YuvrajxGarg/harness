import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { beforeEach, vi } from "vite-plus/test";

const shell = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  popovers: 0,
  toggles: 0,
}));

vi.mock("electron", () => ({
  app: { getLoginItemSettings: () => ({ openAtLogin: false }) },
  nativeImage: { createEmpty: () => ({ isEmpty: () => true }) },
  Tray: class {
    setToolTip() {}
    setTitle() {}
    setImage() {}
    isDestroyed() {
      return false;
    }
    destroy() {}
    on(event: string, listener: () => void) {
      shell.listeners.set(event, listener);
    }
  },
}));
vi.mock("../menuBar/MenuBarPopover.ts", () => ({
  makeMenuBarPopover: () => {
    shell.popovers += 1;
    return { toggle: () => void (shell.toggles += 1), hide: () => {}, dispose: () => {} };
  },
}));

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { installDesktopTray } from "./DesktopTray.ts";

beforeEach(() => {
  shell.listeners.clear();
  shell.popovers = 0;
  shell.toggles = 0;
});

/** Installs the tray on a Mac and clicks it once with a visible, focused window. */
const clickTray = (env: NodeJS.ProcessEnv) => {
  const hide = vi.fn();
  const window = { isDestroyed: () => false, isVisible: () => true, isFocused: () => true, hide };
  const layer = Layer.mergeAll(
    Layer.mock(DesktopIpc.DesktopIpc)({ handle: () => Effect.void }),
    Layer.mock(ElectronApp.ElectronApp)({}),
    Layer.mock(ElectronWindow.ElectronWindow)({
      main: Effect.succeedSome(window as never),
    }),
    Layer.mock(DesktopWindow.DesktopWindow)({}),
    Layer.mock(DesktopAppSettings.DesktopAppSettings)({
      get: Effect.succeed({ runInBackground: false } as never),
    }),
    Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
      platform: "darwin",
      isDevelopment: false,
      isPackaged: false,
      isTestBuild: false,
      dirname: "/repo/apps/desktop/dist-electron",
      path: { join: (...parts: ReadonlyArray<string>) => parts.join("/") },
    } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
    DesktopState.layer,
    Layer.mock(DesktopAssets.DesktopAssets)({
      iconPaths: Effect.succeed({ png: Option.none() } as never),
    }),
  );
  return Effect.gen(function* () {
    yield* installDesktopTray();
    shell.listeners.get("click")?.();
    yield* Effect.yieldNow;
    return { popovers: shell.popovers, toggles: shell.toggles, hidden: hide.mock.calls.length };
  }).pipe(
    Effect.scoped,
    Effect.provide(layer),
    Effect.provideService(HostProcess.Environment, env),
  );
};

describe("the Mac menu bar icon", () => {
  it.effect("shows or hides the window, with no popover, while the preview is off", () =>
    Effect.gen(function* () {
      expect(yield* clickTray({})).toEqual({ popovers: 0, toggles: 0, hidden: 1 });
    }),
  );

  it.effect("opens the popover with VZN_LID_CLOSED_PREVIEW=1", () =>
    Effect.gen(function* () {
      expect(yield* clickTray({ VZN_LID_CLOSED_PREVIEW: "1" })).toEqual({
        popovers: 1,
        toggles: 1,
        hidden: 0,
      });
    }),
  );
});
