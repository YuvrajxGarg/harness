// @effect-diagnostics nodeBuiltinImport:off - The computer-use server is a plain Node process outside Effect.
// @effect-diagnostics globalTimers:off - Steps wait on real time between native input events.
// @effect-diagnostics globalDate:off - Names a temp screenshot file.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  Button,
  Key,
  Point as NutPoint,
  Region,
  clipboard,
  getActiveWindow,
  getWindows,
  imageToJimp,
  keyboard,
  loadImage,
  mouse,
  screen,
  type Image,
} from "@nut-tree-fork/nut-js";

import type { DesktopDriver, MouseButton, Point, Rect } from "./computerTools.ts";
import { parseKeyCombo } from "./keys.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

mouse.config.autoDelayMs = 20;
mouse.config.mouseSpeed = 4000;
keyboard.config.autoDelayMs = 4;

const BUTTONS: Readonly<Record<MouseButton, Button>> = {
  left: Button.LEFT,
  right: Button.RIGHT,
  middle: Button.MIDDLE,
};

const keys = (combo: string) => parseKeyCombo(combo, Key);

async function withKeysHeld<T>(modifiers: string | undefined, action: () => Promise<T>) {
  const held = modifiers?.trim() ? keys(modifiers) : [];
  if (held.length > 0) await keyboard.pressKey(...held);
  try {
    return await action();
  } finally {
    if (held.length > 0) await keyboard.releaseKey(...held);
  }
}

/** macOS 26 removed the call nut-js grabs with; the system screenshot tool still works there. */
async function grab(platform: NodeJS.Platform, region: Rect | undefined): Promise<Image> {
  try {
    return region === undefined
      ? await screen.grab()
      : await screen.grabRegion(new Region(region.x, region.y, region.width, region.height));
  } catch (error) {
    if (platform !== "darwin") throw error;
    const path = NodePath.join(NodeOS.tmpdir(), `vzn-computer-${process.pid}-${Date.now()}.png`);
    const area =
      region === undefined ? [] : [`-R${region.x},${region.y},${region.width},${region.height}`];
    try {
      await execFile("screencapture", ["-x", "-t", "png", ...area, path]);
      return await loadImage(path);
    } finally {
      NodeFS.rmSync(path, { force: true });
    }
  }
}

function drawCursor(
  image: ReturnType<typeof imageToJimp>,
  at: { readonly x: number; readonly y: number },
) {
  const size = 12;
  const red = 0xff2d55ff;
  const width = image.getWidth();
  const height = image.getHeight();
  for (let offset = -size; offset <= size; offset++) {
    for (const thick of [-1, 0, 1]) {
      const x = Math.round(at.x + offset);
      const y = Math.round(at.y + thick);
      if (x >= 0 && x < width && y >= 0 && y < height) image.setPixelColor(red, x, y);
      const vx = Math.round(at.x + thick);
      const vy = Math.round(at.y + offset);
      if (vx >= 0 && vx < width && vy >= 0 && vy < height) image.setPixelColor(red, vx, vy);
    }
  }
}

async function openApp(platform: NodeJS.Platform, name: string) {
  switch (platform) {
    case "darwin":
      await execFile("open", ["-a", name]);
      return;
    case "win32": {
      // Start menu apps, Store apps included, open by AppID; fall back to `start` for an exe.
      const script = `$app = Get-StartApps | Where-Object { $_.Name -like ('*' + $env:VZN_APP_NAME + '*') } | Select-Object -First 1
if ($app) { Start-Process ('shell:AppsFolder\\' + $app.AppID) } else { Start-Process $env:VZN_APP_NAME }`;
      await execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, VZN_APP_NAME: name },
      });
      return;
    }
    default: {
      const child = NodeChildProcess.spawn(name, [], { detached: true, stdio: "ignore" });
      child.unref();
    }
  }
}

async function windowTitles() {
  const titles: Array<string> = [];
  for (const window of await getWindows()) {
    const title = await window.getTitle().catch(() => "");
    if (title !== "" && !titles.includes(title)) titles.push(title);
  }
  return titles;
}

export function makeNutDriver(platform: NodeJS.Platform): DesktopDriver {
  // libnut's window calls end the process with an X error when no window manager answers.
  const windowCalls = platform !== "linux";
  return {
    screenSize: async () => ({ width: await screen.width(), height: await screen.height() }),
    cursor: async () => {
      const at = await mouse.getPosition();
      return { x: at.x, y: at.y };
    },
    move: async (to: Point) => {
      await mouse.setPosition(new NutPoint(to.x, to.y));
    },
    click: (button, count, modifiers) =>
      withKeysHeld(modifiers, async () => {
        for (let index = 0; index < count; index++) await mouse.click(BUTTONS[button]);
      }),
    drag: async (from, to) => {
      await mouse.setPosition(new NutPoint(from.x, from.y));
      await mouse.pressButton(Button.LEFT);
      try {
        // Apps only see a drag when the pointer passes through points on the way.
        for (const fraction of [0.25, 0.5, 0.75, 1]) {
          await mouse.setPosition(
            new NutPoint(
              Math.round(from.x + (to.x - from.x) * fraction),
              Math.round(from.y + (to.y - from.y) * fraction),
            ),
          );
        }
      } finally {
        await mouse.releaseButton(Button.LEFT);
      }
    },
    scroll: async (direction, amount) => {
      if (direction === "up") await mouse.scrollUp(amount);
      else if (direction === "down") await mouse.scrollDown(amount);
      else if (direction === "left") await mouse.scrollLeft(amount);
      else await mouse.scrollRight(amount);
    },
    key: async (combo) => {
      const pressed = keys(combo);
      await keyboard.pressKey(...pressed);
      await keyboard.releaseKey(...pressed);
    },
    type: async (text) => {
      await keyboard.type(text);
    },
    paste: async (text) => {
      const previous = await clipboard.getContent().catch(() => undefined);
      await clipboard.setContent(text);
      const combo = platform === "darwin" ? [Key.LeftCmd, Key.V] : [Key.LeftControl, Key.V];
      await keyboard.pressKey(...combo);
      await keyboard.releaseKey(...combo);
      // The app reads the clipboard after the keystroke; give it that long before restoring.
      await sleep(300);
      if (previous !== undefined) await clipboard.setContent(previous).catch(() => undefined);
    },
    capture: async (size, region) => {
      const shot = imageToJimp(await grab(platform, region));
      shot.resize(size.width, size.height);
      const area = region ?? {
        x: 0,
        y: 0,
        width: await screen.width(),
        height: await screen.height(),
      };
      const cursor = await mouse.getPosition();
      drawCursor(shot, {
        x: ((cursor.x - area.x) * size.width) / area.width,
        y: ((cursor.y - area.y) * size.height) / area.height,
      });
      const jpeg = await shot.quality(75).getBufferAsync("image/jpeg");
      return { data: jpeg.toString("base64"), width: size.width, height: size.height };
    },
    frontWindow: async () => {
      if (!windowCalls) return undefined;
      const title = await (await getActiveWindow()).getTitle();
      return title === "" ? undefined : title;
    },
    windows: async () => (windowCalls ? windowTitles() : []),
    focusWindow: async (part) => {
      if (!windowCalls) return false;
      const lower = part.toLowerCase();
      for (const window of await getWindows()) {
        const title = await window.getTitle().catch(() => "");
        if (title.toLowerCase().includes(lower)) return window.focus();
      }
      return false;
    },
    openApp: (name) => openApp(platform, name),
    sleep,
  };
}
