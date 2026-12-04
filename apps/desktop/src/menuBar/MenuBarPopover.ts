// @effect-diagnostics globalDate:off -- The blur and click times come from Electron callbacks outside any Effect fiber.
import type { DesktopMenuBarAction, DesktopMenuBarEvent } from "@t3tools/contracts";
import * as Electron from "electron";

import {
  MENU_BAR_ACTION_CHANNEL,
  MENU_BAR_EVENT_CHANNEL,
  MENU_BAR_PUBLISH_CHANNEL,
  MENU_BAR_RESIZE_CHANNEL,
  MENU_BAR_STATE_CHANNEL,
} from "../ipc/channels.ts";
import { menuBarAction, popoverBounds, POPOVER_WIDTH } from "./menuBarLogic.ts";

/** A click on the icon blurs the popover first; that click must not open it again. */
const REOPEN_GUARD_MS = 250;

export interface MenuBarPopoverHost {
  readonly createWindow: (
    options: Electron.BrowserWindowConstructorOptions,
  ) => Electron.BrowserWindow;
  readonly iconBounds: () => Electron.Rectangle;
  /** Absolute path of the bundled menubar-preload.cjs. */
  readonly preloadPath: string;
  readonly url: string;
  /** The main window when there is one, hidden or not. */
  readonly main: () => Electron.BrowserWindow | null;
  /** Brings VZN forward, to a thread when one is named. */
  readonly open: (action: Extract<DesktopMenuBarAction, { type: "open" }>) => void;
}

/**
 * The popover under the Mac menu bar icon. It only draws: the main window, already connected and
 * signed in, streams what to show and does what its buttons ask.
 */
export function makeMenuBarPopover(host: MenuBarPopoverHost) {
  let window: Electron.BrowserWindow | null = null;
  let height = 520;
  let hiddenAt = 0;

  const toMain = (event: DesktopMenuBarEvent) => {
    const main = host.main();
    if (main && !main.isDestroyed()) main.webContents.send(MENU_BAR_EVENT_CHANNEL, event);
  };
  const live = () => (window && !window.isDestroyed() ? window : null);
  const place = (target: Electron.BrowserWindow) => {
    const icon = host.iconBounds();
    const { workArea } = Electron.screen.getDisplayMatching(icon);
    target.setBounds(popoverBounds(icon, workArea, height));
  };

  const hide = () => {
    const target = live();
    if (!target?.isVisible()) return;
    target.hide();
    hiddenAt = Date.now();
    toMain({ type: "visibility", visible: false });
  };

  const ensureWindow = () => {
    const existing = live();
    if (existing) return existing;
    const created = host.createWindow({
      width: POPOVER_WIDTH,
      height,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      // A panel takes keys without bringing the main window forward with it.
      type: "panel",
      webPreferences: {
        preload: host.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    created.setAlwaysOnTop(true, "pop-up-menu");
    created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    created.on("blur", hide);
    created.once("closed", () => {
      if (window === created) window = null;
    });
    void created.loadURL(host.url).catch(() => undefined);
    window = created;
    return created;
  };

  const fromPopover = (event: Electron.IpcMainEvent) => {
    const target = live();
    return Boolean(
      target &&
      event.sender === target.webContents &&
      event.senderFrame === target.webContents.mainFrame,
    );
  };
  const fromMain = (event: Electron.IpcMainEvent) => {
    const main = host.main();
    return Boolean(
      main &&
      !main.isDestroyed() &&
      event.sender === main.webContents &&
      event.senderFrame === main.webContents.mainFrame,
    );
  };

  const onPublish = (event: Electron.IpcMainEvent, state: unknown) => {
    const target = live();
    if (!target || !fromMain(event) || typeof state !== "object" || state === null) return;
    const send = () => {
      if (!target.isDestroyed()) target.webContents.send(MENU_BAR_STATE_CHANNEL, state);
    };
    if (target.webContents.isLoadingMainFrame()) target.webContents.once("did-finish-load", send);
    else send();
  };

  const onAction = (event: Electron.IpcMainEvent, value: unknown) => {
    if (!fromPopover(event)) return;
    const action = menuBarAction(value);
    if (!action) return;
    if (action.type === "close") hide();
    else if (action.type === "open") {
      hide();
      host.open(action);
    } else toMain({ type: "action", action });
  };

  const onResize = (event: Electron.IpcMainEvent, next: unknown) => {
    const target = live();
    if (!target || !fromPopover(event) || typeof next !== "number" || !Number.isFinite(next))
      return;
    height = next;
    place(target);
  };

  Electron.ipcMain.on(MENU_BAR_PUBLISH_CHANNEL, onPublish);
  Electron.ipcMain.on(MENU_BAR_ACTION_CHANNEL, onAction);
  Electron.ipcMain.on(MENU_BAR_RESIZE_CHANNEL, onResize);

  return {
    hide,
    toggle: () => {
      if (live()?.isVisible()) return hide();
      if (Date.now() - hiddenAt < REOPEN_GUARD_MS) return;
      const target = ensureWindow();
      place(target);
      target.show();
      target.focus();
      toMain({ type: "visibility", visible: true });
    },
    dispose: () => {
      Electron.ipcMain.removeListener(MENU_BAR_PUBLISH_CHANNEL, onPublish);
      Electron.ipcMain.removeListener(MENU_BAR_ACTION_CHANNEL, onAction);
      Electron.ipcMain.removeListener(MENU_BAR_RESIZE_CHANNEL, onResize);
      live()?.destroy();
      window = null;
    },
  };
}
