// @effect-diagnostics globalDate:off -- Activity times come from another process's wall clock.
// @effect-diagnostics globalTimers:off -- The watcher runs outside any Effect fiber, like the voice popup.
// @effect-diagnostics nodeBuiltinImport:off -- Reads the shared folder the computer-use server writes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Electron from "electron";

import {
  COMPUTER_CONTROL_ACTIVE_PREFIX,
  COMPUTER_CONTROL_DIR_NAME,
  COMPUTER_CONTROL_STOP_FILE,
  computerControlShowing,
  parseComputerControlActivity,
  type ComputerControlActivity,
} from "@t3tools/shared/computerControl";

import { computerControlGlowHtml, computerControlStopHtml } from "./computerControlHtml.ts";

const POLL_MS = 1000;
const STOP_URL = "vzn-computer:stop";
const PILL_WIDTH = 380;
const PILL_HEIGHT = 44;

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Activity of every live computer-use server; notes left by a process that died are removed. */
export function readComputerControlActivities(
  dir: string,
  alive: (pid: number) => boolean = isAlive,
): ReadonlyArray<ComputerControlActivity> {
  let names: ReadonlyArray<string>;
  try {
    names = NodeFS.readdirSync(dir);
  } catch {
    return [];
  }
  const activities: Array<ComputerControlActivity> = [];
  for (const name of names) {
    if (!name.startsWith(COMPUTER_CONTROL_ACTIVE_PREFIX)) continue;
    const path = NodePath.join(dir, name);
    const pid = Number(name.slice(COMPUTER_CONTROL_ACTIVE_PREFIX.length).replace(/\.json$/, ""));
    if (!Number.isInteger(pid) || !alive(pid)) {
      NodeFS.rmSync(path, { force: true });
      continue;
    }
    try {
      const activity = parseComputerControlActivity(NodeFS.readFileSync(path, "utf8"));
      if (activity !== undefined) activities.push(activity);
    } catch {
      // Being rewritten right now; the next poll reads it.
    }
  }
  return activities;
}

function overlayWindow(options: Electron.BrowserWindowConstructorOptions) {
  const window = new Electron.BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    ...options,
  });
  // Claude's screenshots leave these out, so it never sees or clicks its own glow and button.
  window.setContentProtection(true);
  window.setAlwaysOnTop(true, "screen-saver");
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return window;
}

/**
 * While an agent drives the mouse and keyboard, the screen edge glows and a Stop button sits at
 * the top. Stop writes the shared stop file; the agent's tools and hooks end its turn.
 */
class ComputerControlOverlay {
  private glow: Electron.BrowserWindow | null = null;
  private pill: Electron.BrowserWindow | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private showing = false;
  /** After Stop, only a step that starts later brings the glow back. */
  private stoppedAt: number | null = null;
  private readonly dir = NodePath.join(NodeOS.tmpdir(), COMPUTER_CONTROL_DIR_NAME);

  install() {
    if (this.timer) return;
    this.timer = setInterval(() => this.poll(), POLL_MS);
    Electron.app.once("will-quit", () => this.dispose());
  }

  private poll() {
    let activities = readComputerControlActivities(this.dir);
    const stoppedAt = this.stoppedAt;
    if (stoppedAt !== null) {
      activities = activities.filter((activity) => activity.acting && activity.at > stoppedAt);
      if (activities.length > 0) this.stoppedAt = null;
    }
    const showing = computerControlShowing(activities, Date.now());
    if (showing === this.showing) return;
    this.showing = showing;
    if (showing) this.show();
    else this.hide();
  }

  private stop() {
    const now = Date.now();
    try {
      NodeFS.mkdirSync(this.dir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(this.dir, COMPUTER_CONTROL_STOP_FILE), String(now));
    } catch {
      return;
    }
    this.stoppedAt = now;
    this.hide();
  }

  private show() {
    const { bounds, workArea } = Electron.screen.getPrimaryDisplay();
    if (!this.glow || this.glow.isDestroyed()) {
      this.glow = overlayWindow({});
      this.glow.setIgnoreMouseEvents(true);
      void this.glow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(computerControlGlowHtml())}`,
      );
    }
    if (!this.pill || this.pill.isDestroyed()) {
      const pill = overlayWindow({});
      pill.webContents.on("will-navigate", (event, url) => {
        event.preventDefault();
        if (url === STOP_URL) this.stop();
      });
      void pill.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(computerControlStopHtml(STOP_URL))}`,
      );
      this.pill = pill;
    }
    this.glow.setBounds(bounds);
    this.pill.setBounds({
      x: Math.round(workArea.x + (workArea.width - PILL_WIDTH) / 2),
      y: workArea.y + 8,
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
    });
    this.glow.showInactive();
    this.pill.showInactive();
  }

  private hide() {
    this.showing = false;
    this.glow?.hide();
    this.pill?.hide();
  }

  private dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const window of [this.glow, this.pill]) {
      if (window && !window.isDestroyed()) window.destroy();
    }
  }
}

export const computerControlOverlay = new ComputerControlOverlay();
