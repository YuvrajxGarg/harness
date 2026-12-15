// @effect-diagnostics globalRandom:off -- Places each approval card at random, outside any Effect fiber.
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
  COMPUTER_CONTROL_APPROVAL_FILE,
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
/** How far the card may sit left or right of centre, so an agent cannot aim at Allow blind. */
const CARD_JITTER = 160;
const PILL_WIDTH = 380;
const PILL_HEIGHT = 44;
const CARD_WIDTH = 520;
const CARD_HEIGHT = 178;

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
 * The glow and Stop button while an agent drives the computer, and a card with Allow and Deny for
 * every approval an agent waits on, answered through the main window like the menu bar popover.
 */
class ComputerControlOverlay {
  private glow: Electron.BrowserWindow | null = null;
  private pill: Electron.BrowserWindow | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** True while an agent drives the computer, or did a moment ago. */
  private driving = false;
  /** After Stop, only a step that starts later brings the glow back. */
  private stoppedAt: number | null = null;
  private readonly dir = NodePath.join(NodeOS.tmpdir(), COMPUTER_CONTROL_DIR_NAME);
  private main: () => Electron.BrowserWindow | null = () => null;
  /** The main window asked to keep publishing approvals, by its web contents id. */
  private feeding: number | null = null;
  private approval: ShownApproval | null = null;
  /** What the bar window last loaded, so it reloads only when that changes. */
  private shownPage = "";
  private escWatcher: NodeChildProcess.ChildProcess | null = null;
  private platform: NodeJS.Platform | null = null;
  /** Where the current card sits, chosen anew for each request. */
  private placedFor: string | null = null;
  private jitter = 0;
  private allowFirst = true;
  private approvalMarked = false;

  /** Locks the computer tools while a card shows, so an agent cannot press Allow itself. */
  private markApproval(showing: boolean) {
    if (showing === this.approvalMarked) return;
    this.approvalMarked = showing;
    const file = NodePath.join(this.dir, COMPUTER_CONTROL_APPROVAL_FILE);
    try {
      if (showing) {
        NodeFS.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
        NodeFS.writeFileSync(file, "1");
      } else {
        NodeFS.rmSync(file, { force: true });
      }
    } catch {
      // Without the lock the card still works; only the guard is lost.
    }
  }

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
    this.approval = shownApproval(state);
    this.render();
  };

  private toMain(event: DesktopMenuBarEvent) {
    const main = this.main();
    if (main && !main.isDestroyed()) main.webContents.send(MENU_BAR_EVENT_CHANNEL, event);
  }

  /** Asks the main window, once per page it loads, to publish what needs the user. */
  private feed() {
    const main = this.main();
    if (!main || main.isDestroyed() || main.webContents.isLoadingMainFrame()) return;
    const id = main.webContents.id;
    if (this.feeding === id) return;
    this.feeding = id;
    main.webContents.once("did-start-navigation", () => {
      if (this.feeding === id) this.feeding = null;
    });
    this.toMain({ type: "overlay", visible: true });
  }

  /** Esc pressed on the keyboard: the one way to take over besides Stop. */
  private takeOver() {
    try {
      NodeFS.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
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

  /** `key` is the request the clicked card showed; a newer one is never answered by it. */
  private answer(decision: "accept" | "decline", key: string | null = this.approval?.key ?? null) {
    const approval = this.approval;
    if (!approval || approval.sending || key !== approval.key) return;
    this.toMain({ type: "action", action: { type: "answer", key: approval.key, decision } });
  }

  private poll() {
    this.feed();
    let activities = readComputerControlActivities(this.dir);
    const stoppedAt = this.stoppedAt;
    if (stoppedAt !== null) {
      activities = activities.filter((activity) => activity.acting && activity.at > stoppedAt);
      if (activities.length > 0) this.stoppedAt = null;
    }
    const driving = computerControlShowing(activities, Date.now());
    if (driving === this.driving) return;
    this.driving = driving;
    this.render();
  }

  private stop() {
    const now = Date.now();
    try {
      NodeFS.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      NodeFS.writeFileSync(NodePath.join(this.dir, COMPUTER_CONTROL_STOP_FILE), String(now));
    } catch {
      return;
    }
    this.stoppedAt = now;
    this.driving = false;
    // Stop also refuses what Claude was waiting on, so the turn can end.
    this.answer("decline");
    this.render();
  }

  private ensureWindows() {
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
        const [base, query] = url.split("?");
        const key = new URLSearchParams(query ?? "").get("key");
        if (base === STOP_URL) this.stop();
        else if (base === ALLOW_URL) this.answer("accept", key);
        else if (base === DENY_URL) this.answer("decline", key);
      });
      this.pill = pill;
      this.shownPage = "";
    }
    return { glow: this.glow, pill: this.pill };
  }

  /** The glow while driving; the bar while driving or while an approval waits. */
  private render() {
    const approval = this.approval;
    if (this.driving) this.startEscWatcher();
    else this.stopEscWatcher();
    if (!this.driving && approval === null) {
      this.markApproval(false);
      this.glow?.hide();
      this.pill?.hide();
      return;
    }
    const { glow, pill } = this.ensureWindows();
    const { bounds, workArea } = Electron.screen.getPrimaryDisplay();
    const page = approval
      ? computerControlApprovalHtml(
          approval,
          {
            stop: this.driving ? STOP_URL : null,
            allow: `${ALLOW_URL}?key=${encodeURIComponent(approval.key)}`,
            deny: `${DENY_URL}?key=${encodeURIComponent(approval.key)}`,
          },
          approval.sending,
          this.allowFirst,
        )
      : computerControlStopHtml(STOP_URL);
    const width = approval ? CARD_WIDTH : PILL_WIDTH;
    const height = approval ? CARD_HEIGHT : PILL_HEIGHT;
    if (approval && approval.key !== this.placedFor) {
      this.placedFor = approval.key;
      this.jitter = Math.round((Math.random() * 2 - 1) * CARD_JITTER);
      this.allowFirst = Math.random() < 0.5;
    }
    this.markApproval(approval !== null);
    pill.setBounds({
      x: Math.round(workArea.x + (workArea.width - width) / 2 + (approval ? this.jitter : 0)),
      y: workArea.y + 8,
      width,
      height,
    });
    if (page !== this.shownPage) {
      this.shownPage = page;
      void pill.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    }
    pill.showInactive();
    if (this.driving) {
      glow.setBounds(bounds);
      glow.showInactive();
    } else {
      glow.hide();
    }
  }

  private dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    Electron.ipcMain.removeListener(MENU_BAR_PUBLISH_CHANNEL, this.onPublish);
    this.stopEscWatcher();
    this.markApproval(false);
    for (const window of [this.glow, this.pill]) {
      if (window && !window.isDestroyed()) window.destroy();
    }
  }
}

export const computerControlOverlay = new ComputerControlOverlay();
