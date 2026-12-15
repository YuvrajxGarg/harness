// @effect-diagnostics globalDate:off globalDateInEffect:off globalTimers:off -- The tray animates on one plain timer outside any Effect runtime, like QuitHold.
import type {
  DesktopBackgroundSettings,
  DesktopTrayFrame,
  DesktopTraySprites,
  DesktopTrayStatus,
  DesktopTrayThread,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { lidClosedPreview } from "@t3tools/shared/lidClosedPreview";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import { msg } from "gt-i18n";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as IpcChannels from "../ipc/channels.ts";
import { makeMenuBarPopover } from "../menuBar/MenuBarPopover.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  launchedFromLoginItem,
  loginItemQueryFor,
  loginItemSettingsFor,
  openAtLoginShown,
  openAtLoginSupported,
  osReportsOpenAtLogin,
  type LoginItemTarget,
} from "./LoginItem.ts";
import {
  EMPTY_TRAY_STATUS,
  normalizeTrayStatus,
  trayFrameSizeOk,
  trayMode,
  trayThreadLabel,
  trayTick,
  type TrayMode,
} from "./TrayPetLogic.ts";

const { logInfo: logTrayInfo, logWarning: logTrayWarning } = makeComponentLogger("desktop-tray");

export class DesktopTrayError extends Schema.TaggedError<DesktopTrayError>()("DesktopTrayError", {
  operation: Schema.Literals(["set-login-item", "read-login-item", "create-tray"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Desktop tray ${this.operation} failed.`;
  }
}

const PngDataUrl = Schema.String.check(
  Schema.isMaxLength(32_768),
  Schema.isPattern(/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i),
);
const TrayFrame = Schema.Struct({ x1: PngDataUrl, x2: PngDataUrl });
const TrayFrames = Schema.Array(TrayFrame).check(Schema.isMinLength(1), Schema.isMaxLength(8));
const TraySprites = Schema.Struct({
  key: Schema.String.check(Schema.isMaxLength(512)),
  idle: TrayFrame,
  blink: TrayFrame,
  sleep: TrayFrame,
  working: TrayFrames,
  needsYou: TrayFrames,
  blocked: TrayFrame,
});
const TrayThread = Schema.Struct({
  environmentId: Schema.String.check(Schema.isMaxLength(256)),
  threadId: Schema.String.check(Schema.isMaxLength(256)),
  title: Schema.String.check(Schema.isMaxLength(1_000)),
});
const TrayStatus = Schema.Struct({
  working: Schema.Number,
  needsYou: Schema.Number,
  blocked: Schema.Number,
  needsYouThreads: Schema.Array(TrayThread).check(Schema.isMaxLength(20)),
});
const BackgroundSettings = Schema.Struct({
  runInBackground: Schema.Boolean,
  openAtLogin: Schema.Boolean,
  openAtLoginSupported: Schema.Boolean,
});

interface TrayImages {
  readonly key: string;
  readonly idle: Electron.NativeImage;
  readonly blink: Electron.NativeImage;
  readonly sleep: Electron.NativeImage;
  readonly blocked: Electron.NativeImage;
  readonly working: ReadonlyArray<Electron.NativeImage>;
  readonly needsYou: ReadonlyArray<Electron.NativeImage>;
}

/** Throws on an empty or oversized frame, so the caller falls back to the logo icon. */
function frameImage(frame: DesktopTrayFrame): Electron.NativeImage {
  const image = Electron.nativeImage.createEmpty();
  image.addRepresentation({ scaleFactor: 1, dataURL: frame.x1 });
  image.addRepresentation({ scaleFactor: 2, dataURL: frame.x2 });
  if (image.isEmpty() || !trayFrameSizeOk(image.getSize(1)) || !trayFrameSizeOk(image.getSize(2))) {
    throw new Error("tray frame is empty or larger than 64x64 px");
  }
  return image;
}

function spriteImages(sprites: DesktopTraySprites): TrayImages {
  return {
    key: sprites.key,
    idle: frameImage(sprites.idle),
    blink: frameImage(sprites.blink),
    sleep: frameImage(sprites.sleep),
    blocked: frameImage(sprites.blocked),
    working: sprites.working.map(frameImage),
    needsYou: sprites.needsYou.map(frameImage),
  };
}

function counterLabel(status: DesktopTrayStatus): string {
  const parts: string[] = [];
  if (status.working > 0) parts.push(m(msg("{count} working"), { count: String(status.working) }));
  if (status.needsYou > 0) {
    parts.push(m(msg("{count} need you"), { count: String(status.needsYou) }));
  }
  if (status.blocked > 0) parts.push(m(msg("{count} blocked"), { count: String(status.blocked) }));
  return parts.length > 0 ? parts.join(" · ") : m(msg("All quiet"));
}

/**
 * The menu-bar pet: the lead agent's face in the macOS menu bar or Windows tray, animated by
 * the crew's state. It is also the way back to VZN while it runs in the background.
 */
export const installDesktopTray = Effect.fn("desktop.tray.install")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const state = yield* DesktopState.DesktopState;
  const assets = yield* DesktopAssets.DesktopAssets;
  const argv = yield* HostProcess.Arguments;
  const execPath = yield* HostProcess.ExecutablePath;
  const context = yield* Effect.context<
    | DesktopWindow.DesktopWindow
    | DesktopAppSettings.DesktopAppSettings
    | ElectronApp.ElectronApp
    | ElectronWindow.ElectronWindow
    | DesktopState.DesktopState
  >();
  const run = Effect.runForkWith(context);
  const runSync = Effect.runSyncWith(context);
  const platform = environment.platform;
  const dev = environment.isDevelopment || !environment.isPackaged;
  const appName = dev ? m(msg("VZN Dev")) : "VZN";

  const loginTarget: LoginItemTarget = {
    platform,
    isPackaged: environment.isPackaged,
    isDevelopment: environment.isDevelopment,
    isTestBuild: environment.isTestBuild,
    execPath,
  };
  const applyLoginItem = Effect.fn("desktop.tray.applyLoginItem")(function* (openAtLogin: boolean) {
    const loginSettings = loginItemSettingsFor(loginTarget, openAtLogin);
    if (loginSettings === null) return;
    const electronSettings: Electron.Settings = { openAtLogin: loginSettings.openAtLogin };
    if (loginSettings.path !== undefined) electronSettings.path = loginSettings.path;
    if (loginSettings.args !== undefined) electronSettings.args = [...loginSettings.args];
    yield* Effect.try({
      try: () => Electron.app.setLoginItemSettings(electronSettings),
      catch: (cause) => new DesktopTrayError({ operation: "set-login-item", cause }),
    }).pipe(Effect.catch((error) => logTrayWarning(error.message, { cause: error.cause })));
  });
  /** A user's flip of "Open at login": writes the OS login item, then remembers the choice. */
  const setOpenAtLogin = (enabled: boolean) =>
    applyLoginItem(enabled).pipe(Effect.andThen(appSettings.setOpenAtLogin(enabled)));

  // The OS owns the login item. Startup only reads it and never re-applies the stored choice,
  // so a user who removes VZN from their login items keeps it removed.
  const loginQuery = loginItemQueryFor(loginTarget);
  const readLoginItem = Effect.try({
    try: (): Electron.LoginItemSettings | null => {
      if (loginQuery === null) return null;
      const options: Electron.LoginItemSettingsOptions = {};
      if (loginQuery.path !== undefined) options.path = loginQuery.path;
      if (loginQuery.args !== undefined) options.args = [...loginQuery.args];
      return Electron.app.getLoginItemSettings(options);
    },
    catch: (cause) => new DesktopTrayError({ operation: "read-login-item", cause }),
  }).pipe(
    Effect.tapError((error) => logTrayWarning(error.message, { cause: error.cause })),
    Effect.orElseSucceed(() => null),
  );
  const readOpenAtLogin = readLoginItem.pipe(
    Effect.map((item) =>
      openAtLoginShown(loginTarget, item === null ? null : osReportsOpenAtLogin(platform, item)),
    ),
  );

  const settings = yield* appSettings.get;
  const startupLoginItem = yield* readLoginItem;
  const wasOpenedAtLogin = platform === "darwin" && startupLoginItem?.wasOpenedAtLogin === true;
  if (
    settings.runInBackground &&
    launchedFromLoginItem({ target: loginTarget, argv, wasOpenedAtLogin })
  ) {
    yield* Ref.set(state.startHidden, true);
    yield* logTrayInfo("launched at login; starting in the tray");
  }

  const iconPaths = yield* assets.iconPaths;
  const fallback = Option.match(iconPaths.png, {
    onNone: () => Electron.nativeImage.createEmpty(),
    onSome: (path) => {
      const image = Electron.nativeImage.createFromPath(path);
      return image.isEmpty() ? image : image.resize({ width: 18, height: 18, quality: "best" });
    },
  });

  const created = yield* Effect.try({
    try: () => new Electron.Tray(fallback),
    catch: (cause) => new DesktopTrayError({ operation: "create-tray", cause }),
  }).pipe(
    Effect.tapError((error) => logTrayWarning(error.message, { cause: error.cause })),
    Effect.option,
  );
  if (Option.isNone(created)) return;
  const tray = created.value;
  // Closing the window may hide it to the tray only now that a tray exists.
  yield* Ref.set(state.trayAvailable, true);
  tray.setToolTip(appName);
  if (platform === "darwin" && dev) tray.setTitle("DEV");
  else if (platform === "darwin" && fallback.isEmpty()) tray.setTitle("VZN");

  let images: TrayImages | null = null;
  let status: DesktopTrayStatus = EMPTY_TRAY_STATUS;
  let idleSince = Date.now();
  let mode: TrayMode | null = null;
  let tick = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown: Electron.NativeImage | null = null;

  const show = (image: Electron.NativeImage) => {
    if (image === shown || tray.isDestroyed()) return;
    shown = image;
    tray.setImage(image);
  };

  const render = () => {
    clearTimeout(timer);
    timer = undefined;
    if (tray.isDestroyed()) return;
    const nextMode = trayMode(status, idleSince, Date.now());
    if (nextMode !== mode) {
      mode = nextMode;
      tick = 0;
    }
    if (images === null) {
      show(fallback);
      return;
    }
    const step = trayTick(nextMode, tick, {
      working: status.working,
      workingFrames: images.working.length,
      needsYouFrames: images.needsYou.length,
    });
    const image =
      step.set === "working"
        ? images.working[step.index]
        : step.set === "needsYou"
          ? images.needsYou[step.index]
          : images[step.set];
    if (image) show(image);
    tick += 1;
    if (step.delayMs !== null) timer = setTimeout(render, step.delayMs);
  };

  const sendThreadToRenderer = Effect.fn("desktop.tray.sendThreadToRenderer")(function* (
    thread: DesktopTrayThread,
  ) {
    const window = yield* electronWindow.main;
    if (Option.isSome(window) && !window.value.isDestroyed()) {
      window.value.webContents.send(IpcChannels.TRAY_OPEN_THREAD_CHANNEL, thread);
    }
  });

  const openThread = (thread: DesktopTrayThread) =>
    run(
      desktopWindow.activate.pipe(Effect.andThen(sendThreadToRenderer(thread)), Effect.ignoreCause),
    );

  const toggleWindow = () =>
    run(
      Effect.gen(function* () {
        const window = yield* electronWindow.main;
        if (
          Option.isSome(window) &&
          !window.value.isDestroyed() &&
          window.value.isVisible() &&
          window.value.isFocused()
        ) {
          window.value.hide();
          return;
        }
        yield* desktopWindow.activate;
      }).pipe(Effect.ignoreCause),
    );

  const buildMenu = () => {
    const current = runSync(appSettings.get);
    const supported = openAtLoginSupported(loginTarget);
    const openAtLogin = runSync(readOpenAtLogin);
    const threads = status.needsYouThreads.map((thread): Electron.MenuItemConstructorOptions => ({
      label: trayThreadLabel(thread.title),
      click: () => openThread(thread),
    }));
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: dev ? `${appName} · ${counterLabel(status)}` : counterLabel(status),
        enabled: false,
      },
      ...(threads.length > 0 ? [{ type: "separator" as const }, ...threads] : []),
      { type: "separator" },
      {
        label: dev ? m(msg("Open VZN Dev")) : m(msg("Open VZN")),
        click: () => run(desktopWindow.activate.pipe(Effect.ignoreCause)),
      },
      {
        label: m(msg("Run in background")),
        type: "checkbox",
        checked: current.runInBackground,
        click: (item) => run(appSettings.setRunInBackground(item.checked).pipe(Effect.ignoreCause)),
      },
      {
        label: m(msg("Open at login")),
        type: "checkbox",
        checked: openAtLogin,
        enabled: supported,
        // The only path (with the Settings toggle) that writes the OS login item.
        click: (item) => run(setOpenAtLogin(item.checked).pipe(Effect.ignoreCause)),
      },
      { type: "separator" },
      {
        label: dev ? m(msg("Quit VZN Dev")) : m(msg("Quit VZN")),
        click: () => run(electronApp.quit),
      },
    ];
    return Electron.Menu.buildFromTemplate(template);
  };

  // A click shows or hides the window. In the lid-closed preview, a Mac click opens the popover.
  const popover =
    platform === "darwin" && (yield* lidClosedPreview)
      ? makeMenuBarPopover({
          createWindow: (options) =>
            runSync(electronWindow.create(options, { auxiliary: true }).pipe(Effect.orDie)),
          iconBounds: () => tray.getBounds(),
          preloadPath: environment.path.join(environment.dirname, "menubar-preload.cjs"),
          url: `${getDesktopUrl(environment)}menubar.html`,
          main: () => Option.getOrNull(runSync(electronWindow.main)),
          open: ({ thread }) =>
            thread ? openThread(thread) : run(desktopWindow.activate.pipe(Effect.ignoreCause)),
        })
      : null;

  // Linux trays rarely report clicks, so they keep a standing menu instead.
  const refreshLinuxMenu = () => {
    if (platform === "linux" && !tray.isDestroyed()) tray.setContextMenu(buildMenu());
  };
  if (platform === "linux") refreshLinuxMenu();
  else {
    tray.on("click", popover ? popover.toggle : toggleWindow);
    tray.on("right-click", () => {
      popover?.hide();
      tray.popUpContextMenu(buildMenu());
    });
  }
  render();

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SET_TRAY_SPRITES_CHANNEL,
      payload: Schema.NullOr(TraySprites),
      result: Schema.Void,
      handler: (sprites) =>
        Effect.sync(() => {
          if (sprites === null) {
            images = null;
            shown = null;
            render();
            return;
          }
          if (images?.key === sprites.key) return;
          try {
            images = spriteImages(sprites);
          } catch {
            images = null;
          }
          shown = null;
          render();
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SET_TRAY_STATUS_CHANNEL,
      payload: TrayStatus,
      result: Schema.Void,
      handler: (next) =>
        Effect.sync(() => {
          status = normalizeTrayStatus(next);
          if (status.working > 0 || status.needsYou > 0 || status.blocked > 0)
            idleSince = Date.now();
          else if (mode !== "idle" && mode !== "asleep") idleSince = Date.now();
          refreshLinuxMenu();
          // Only a change of mode restarts the timer; otherwise the running one keeps its pace.
          const nextMode = trayMode(status, idleSince, Date.now());
          if (nextMode !== mode || timer === undefined) render();
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.GET_BACKGROUND_SETTINGS_CHANNEL,
      payload: Schema.Void,
      result: BackgroundSettings,
      handler: () =>
        Effect.all([appSettings.get, readOpenAtLogin]).pipe(
          Effect.map(([current, openAtLogin]): DesktopBackgroundSettings => ({
            runInBackground: current.runInBackground,
            openAtLogin,
            openAtLoginSupported: openAtLoginSupported(loginTarget),
          })),
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SET_RUN_IN_BACKGROUND_CHANNEL,
      payload: Schema.Boolean,
      result: Schema.Void,
      handler: (enabled) =>
        appSettings.setRunInBackground(enabled).pipe(
          Effect.tap(() => Effect.sync(refreshLinuxMenu)),
          Effect.asVoid,
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SET_OPEN_AT_LOGIN_CHANNEL,
      payload: Schema.Boolean,
      result: Schema.Void,
      handler: (enabled) =>
        setOpenAtLogin(enabled).pipe(
          Effect.tap(() => Effect.sync(refreshLinuxMenu)),
          Effect.asVoid,
        ),
    }),
  );

  yield* Effect.addFinalizer(() =>
    Ref.set(state.trayAvailable, false).pipe(
      Effect.andThen(
        Effect.sync(() => {
          popover?.dispose();
          clearTimeout(timer);
          if (!tray.isDestroyed()) tray.destroy();
        }),
      ),
    ),
  );
  yield* logTrayInfo("tray installed", { dev });
});
