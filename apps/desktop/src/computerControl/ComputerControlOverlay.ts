// @effect-diagnostics globalDate:off -- Activity times come from another process's wall clock.
// @effect-diagnostics globalTimers:off -- The watcher runs outside any Effect fiber, like the voice popup.
// @effect-diagnostics nodeBuiltinImport:off -- Reads the shared folder the computer-use server writes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Electron from "electron";

import {
  COMPUTER_CONTROL_ACTIVE_PREFIX,
  COMPUTER_CONTROL_DIR_NAME,
  COMPUTER_CONTROL_STOP_FILE,
  COMPUTER_CONTROL_TAKEOVER_FILE,
  computerControlShowing,
  parseComputerControlActivity,
  type ComputerControlActivity,
} from "@t3tools/shared/computerControl";

import type { DesktopMenuBarEvent } from "@t3tools/contracts";

import { MENU_BAR_EVENT_CHANNEL, MENU_BAR_PUBLISH_CHANNEL } from "../ipc/channels.ts";
import {
  computerControlApprovalHtml,
  computerControlGlowHtml,
  computerControlStopHtml,
  type ComputerControlApproval,
} from "./computerControlHtml.ts";

const POLL_MS = 1000;
const STOP_URL = "vzn-computer:stop";
const ALLOW_URL = "vzn-computer:allow";
const DENY_URL = "vzn-computer:deny";
const PILL_WIDTH = 380;
const PILL_HEIGHT = 44;
const CARD_WIDTH = 460;
const CARD_HEIGHT = 140;

// Reads the hardware key state, which Claude's own synthetic key presses do not change, and
// prints "esc" when Esc goes down. Background-only so it gets no Dock tile; ends with VZN.
const ESC_POLLER_SCRIPT = `
ObjC.import("AppKit");
$.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited);
ObjC.import("CoreGraphics");
ObjC.import("unistd");
function run() {
  const ESCAPE = 53;
  let down = false;
  while ($.getppid() !== 1) {
    const now = $.CGEventSourceKeyState(1, ESCAPE);
    if (now && !down) console.log("esc");
    down = now;
    delay(0.03);
  }
  return "orphaned";
}`;

/** An approval the main window published for the menu bar, as far as the bar needs it. */
export interface ShownApproval extends ComputerControlApproval {
  readonly key: string;
  readonly sending: boolean;
}

/** Reads the approval out of the menu bar state the main window publishes. */
export function shownApproval(state: unknown): ShownApproval | null {
  if (typeof state !== "object" || state === null) return null;
  const approval = (state as { approval?: unknown }).approval;
  if (typeof approval !== "object" || approval === null) return null;
  const value = approval as Record<string, unknown>;
  const request = value.request as Record<string, unknown> | null | undefined;
  if (
    typeof value.key !== "string" ||
    value.question === true ||
    value.outcome !== null ||
    typeof request !== "object" ||
    request === null
  ) {
    return null;
  }
  const text = (field: unknown) => (typeof field === "string" ? field.trim() : "");
  const detail =
    text(request.detail) || text(request.reason) || text(request.requestKind) || "approval";
  return {
    key: value.key,
    task: text(value.task),
    detail,
    sending: value.sending === true,
  };
}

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
 * the top. Stop writes the shared stop file; the agent's tools and hooks end its turn. An approval
 * the agent waits on shows in the bar with Allow and Deny, answered through the main window as the
 * menu bar popover answers it, so the user need not open VZN.
 */
class ComputerControlOverlay {
  private glow: Electron.BrowserWindow | null = null;
  private pill: Electron.BrowserWindow | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private showing = false;
  /** After Stop, only a step that starts later brings the glow back. */
  private stoppedAt: number | null = null;
  private readonly dir = NodePath.join(NodeOS.tmpdir(), COMPUTER_CONTROL_DIR_NAME);
  private main: () => Electron.BrowserWindow | null = () => null;
  private approval: ShownApproval | null = null;
  /** What the bar window last loaded, so it reloads only when that changes. */
  private shownPage = "";
  private escWatcher: NodeChildProcess.ChildProcess | null = null;
  private platform: NodeJS.Platform | null = null;

  /** `main` is the window that publishes approvals and answers them. */
  install(platform: NodeJS.Platform, main: () => Electron.BrowserWindow | null = () => null) {
    if (this.timer) return;
    this.platform = platform;
    this.main = main;
    this.timer = setInterval(() => this.poll(), POLL_MS);
    Electron.ipcMain.on(MENU_BAR_PUBLISH_CHANNEL, this.onPublish);
    Electron.app.once("will-quit", () => this.dispose());
  }

  private readonly onPublish = (event: Electron.IpcMainEvent, state: unknown) => {
    const main = this.main();
    if (!main || main.isDestroyed() || event.sender !== main.webContents) return;
    this.approval = this.showing ? shownApproval(state) : null;
    if (this.showing) this.layout();
  };

  private toMain(event: DesktopMenuBarEvent) {
    const main = this.main();
    if (main && !main.isDestroyed()) main.webContents.send(MENU_BAR_EVENT_CHANNEL, event);
  }

  /** Esc pressed on the keyboard: the one way to take over besides Stop. */
  private takeOver() {
    try {
      NodeFS.mkdirSync(this.dir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(this.dir, COMPUTER_CONTROL_TAKEOVER_FILE),
        String(Date.now()),
      );
    } catch {
      // Stop still works.
    }
  }

  private startEscWatcher() {
    if (this.escWatcher || this.platform !== "darwin") return;
    const child = NodeChildProcess.spawn(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", ESC_POLLER_SCRIPT],
      {
        // JXA console.log writes to stderr.
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let buffered = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      if (lines.some((line) => line.trim() === "esc")) this.takeOver();
    });
    child.on("error", () => undefined);
    child.once("exit", () => {
      if (this.escWatcher === child) this.escWatcher = null;
    });
    this.escWatcher = child;
  }

  private stopEscWatcher() {
    this.escWatcher?.kill();
    this.escWatcher = null;
  }

  private answer(decision: "accept" | "decline") {
    const approval = this.approval;
    if (!approval || approval.sending) return;
    this.toMain({ type: "action", action: { type: "answer", key: approval.key, decision } });
  }

  private poll() {
    let activities = readComputerControlActivities(this.dir);
    const stoppedAt = this.stoppedAt;
    if (stoppedAt !== null) {
      activities = activities.filter((activity) => activity.acting && activity.at > stoppedAt);
      if (activities.length > 0) this.stoppedAt = null;
    }
    // An approval Claude waits on keeps the bar up after the glow would fade.
    const showing =
      computerControlShowing(activities, Date.now()) ||
      (this.showing && this.approval !== null && this.stoppedAt === null);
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
    const approval = this.approval;
    // Stop also refuses what Claude was waiting on, so the turn can end.
    if (approval && !approval.sending) {
      this.toMain({
        type: "action",
        action: { type: "answer", key: approval.key, decision: "decline" },
      });
    }
    this.hide();
  }

  private show() {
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
        else if (url === ALLOW_URL) this.answer("accept");
        else if (url === DENY_URL) this.answer("decline");
      });
      this.pill = pill;
      this.shownPage = "";
    }
    this.toMain({ type: "overlay", visible: true });
    this.startEscWatcher();
    this.layout();
    this.glow.showInactive();
    this.pill.showInactive();
  }

  /** Sizes the bar for what it shows: the Stop pill, or an approval with Allow and Deny. */
  private layout() {
    const pill = this.pill;
    const glow = this.glow;
    if (!pill || pill.isDestroyed() || !glow || glow.isDestroyed()) return;
    const { bounds, workArea } = Electron.screen.getPrimaryDisplay();
    const approval = this.approval;
    const page = approval
      ? computerControlApprovalHtml(
          approval,
          { stop: STOP_URL, allow: ALLOW_URL, deny: DENY_URL },
          approval.sending,
        )
      : computerControlStopHtml(STOP_URL);
    const width = approval ? CARD_WIDTH : PILL_WIDTH;
    const height = approval ? CARD_HEIGHT : PILL_HEIGHT;
    glow.setBounds(bounds);
    pill.setBounds({
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: workArea.y + 8,
      width,
      height,
    });
    if (page !== this.shownPage) {
      this.shownPage = page;
      void pill.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    }
  }

  private hide() {
    this.showing = false;
    this.approval = null;
    this.toMain({ type: "overlay", visible: false });
    this.stopEscWatcher();
    this.glow?.hide();
    this.pill?.hide();
  }

  private dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    Electron.ipcMain.removeListener(MENU_BAR_PUBLISH_CHANNEL, this.onPublish);
    this.stopEscWatcher();
    for (const window of [this.glow, this.pill]) {
      if (window && !window.isDestroyed()) window.destroy();
    }
  }
}

export const computerControlOverlay = new ComputerControlOverlay();
