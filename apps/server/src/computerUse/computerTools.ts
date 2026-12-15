// @effect-diagnostics globalDate:off - Compared with the time the desktop app writes when the user presses Esc.
import {
  COMPUTER_CONTROL_PAUSED_MARKER,
  COMPUTER_CONTROL_STOPPED_MARKER,
} from "@t3tools/shared/computerControl";

import type { McpContent, McpTool, McpToolResult } from "./mcpStdio.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect extends Point {
  readonly width: number;
  readonly height: number;
}

export type MouseButton = "left" | "right" | "middle";
export type ScrollDirection = "up" | "down" | "left" | "right";

/** The native side, in logical screen points. */
export interface DesktopDriver {
  readonly screenSize: () => Promise<{ readonly width: number; readonly height: number }>;
  readonly cursor: () => Promise<Point>;
  readonly move: (to: Point) => Promise<void>;
  readonly click: (
    button: MouseButton,
    count: number,
    modifiers: string | undefined,
  ) => Promise<void>;
  readonly drag: (from: Point, to: Point) => Promise<void>;
  readonly scroll: (direction: ScrollDirection, amount: number) => Promise<void>;
  readonly key: (combo: string) => Promise<void>;
  readonly type: (text: string) => Promise<void>;
  readonly paste: (text: string) => Promise<void>;
  /** A JPEG of `region` (the whole screen when absent) at most `width` by `height`, cursor drawn. */
  readonly capture: (
    size: { readonly width: number; readonly height: number },
    region?: Rect,
  ) => Promise<{ readonly data: string; readonly width: number; readonly height: number }>;
  readonly frontWindow: () => Promise<string | undefined>;
  readonly windows: () => Promise<ReadonlyArray<string>>;
  readonly focusWindow: (title: string) => Promise<boolean>;
  readonly openApp: (name: string) => Promise<void>;
  readonly sleep: (ms: number) => Promise<void>;
}

/** The desktop app's side: when Stop was pressed, and where to say an agent is acting. */
export interface ControlChannel {
  readonly stopAt: () => number;
  readonly activity: (acting: boolean) => void;
  /** When the user last pressed Esc to take over, in milliseconds. */
  readonly takeoverAt?: () => number;
  /** True while VZN shows an approval card, which the agent must not answer itself. */
  readonly approvalPending?: () => boolean;
}

// Claude downsamples past ~1.15 megapixels or 1568 px on the long edge; send that size so the
// coordinates Claude reads off the image are the ones it clicks.
const MAX_LONG_EDGE = 1568;
const MAX_PIXELS = 1.15 * 1024 * 1024;
const MAX_STEPS = 40;
const DEFAULT_SETTLE_MS = 400;
const MAX_WAIT_MS = 10_000;
/** An Esc seen this soon around Claude's own Escape key press is Claude's, not the user's. */
const OWN_ESCAPE_MS = 600;

export function fitForModel(width: number, height: number) {
  const scale = Math.min(
    1,
    MAX_LONG_EDGE / Math.max(width, height),
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  return { width: Math.floor(width * scale), height: Math.floor(height * scale) };
}

const COORDINATE = {
  type: "array",
  items: { type: "number" },
  minItems: 2,
  maxItems: 2,
  description: "[x, y] in the latest screenshot's pixels.",
} as const;

export const COMPUTER_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: "computer",
    description: `Drive this computer's mouse and keyboard, then see the screen.

Give every step you can already plan in one call: they run in order, and one screenshot comes back after the last. Call with no steps to only look. Coordinates are pixels of the latest screenshot.

Steps:
- click, double_click, triple_click, right_click, middle_click: at coordinate (or where the cursor is). modifiers like "cmd" or "shift" hold keys while clicking.
- move: to coordinate. drag: from coordinate to "to".
- scroll: at coordinate; direction up, down, left or right; amount in wheel notches (default 5).
- type: text, typed key by key. paste: text through the clipboard, for long text.
- key: a key or combination, such as "Return", "cmd+c", "ctrl+shift+t".
- wait: ms, for an app or page to load.

If the user presses Esc or Stop, the call ends early and says so: stop and ask them before you act again.`,
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          maxItems: MAX_STEPS,
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: [
                  "click",
                  "double_click",
                  "triple_click",
                  "right_click",
                  "middle_click",
                  "move",
                  "drag",
                  "scroll",
                  "type",
                  "paste",
                  "key",
                  "wait",
                ],
              },
              coordinate: COORDINATE,
              to: COORDINATE,
              text: { type: "string" },
              modifiers: { type: "string" },
              direction: { type: "string", enum: ["up", "down", "left", "right"] },
              amount: { type: "number" },
              ms: { type: "number" },
            },
            required: ["action"],
            additionalProperties: false,
          },
        },
        screenshot: {
          type: "boolean",
          description: "Send a screenshot after the steps (default true).",
        },
        settle_ms: {
          type: "number",
          description: `Wait this long after the last step before the screenshot (default ${DEFAULT_SETTLE_MS}).`,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zoom",
    description:
      "See part of the screen at full detail, to read small text. Region is [x1, y1, x2, y2] in the latest screenshot's pixels. Keep clicking with coordinates from full screenshots, not from a zoom.",
    inputSchema: {
      type: "object",
      properties: {
        region: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 },
      },
      required: ["region"],
      additionalProperties: false,
    },
  },
  {
    name: "confirm",
    description:
      'Ask the user before a step that pays, buys or spends money, sends or posts a message, email or file, deletes or overwrites data, or changes account, password or security settings. They answer on the bar at the top of their screen. Name exactly what will happen, such as: Send render.mp4 to the WhatsApp group "Team" as a document. Do that step only if this returns that they allowed it.',
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "Exactly what will happen, in a short sentence the user can approve.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "apps",
    description:
      'List open windows, open an app by name (such as "Adobe Premiere Pro 2025" or "WhatsApp"), or bring a window to the front by part of its title.',
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "open", "focus"] },
        name: { type: "string" },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
];

interface Step {
  readonly action: string;
  readonly coordinate?: ReadonlyArray<number>;
  readonly to?: ReadonlyArray<number>;
  readonly text?: string;
  readonly modifiers?: string;
  readonly direction?: string;
  readonly amount?: number;
  readonly ms?: number;
}

const CLICKS: Readonly<Record<string, readonly [MouseButton, number]>> = {
  click: ["left", 1],
  double_click: ["left", 2],
  triple_click: ["left", 3],
  right_click: ["right", 1],
  middle_click: ["middle", 1],
};

const text = (value: string): McpContent => ({ type: "text", text: value });

function stringArg(args: Readonly<Record<string, unknown>>, key: string) {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

/** One computer-use session: remembers which Stop and which Esc it has seen. */
export function makeComputerTools(driver: DesktopDriver, control: ControlChannel) {
  let seenStop = control.stopAt();
  let seenTakeover = control.takeoverAt?.() ?? 0;
  /** When Claude itself last pressed Escape, so that press is not taken as the user's. */
  let ownEscape: { readonly from: number; readonly until: number } | undefined;
  let imageSize: { width: number; height: number } | undefined;

  const screenScale = async () => {
    const screen = await driver.screenSize();
    const image = fitForModel(screen.width, screen.height);
    imageSize = image;
    return { screen, image, x: screen.width / image.width, y: screen.height / image.height };
  };

  const toScreen = async (coordinate: ReadonlyArray<number> | undefined, what: string) => {
    if (coordinate === undefined) return undefined;
    const [x, y] = coordinate;
    if (typeof x !== "number" || typeof y !== "number") {
      throw new Error(`${what} needs [x, y].`);
    }
    const scale = await screenScale();
    if (x < 0 || y < 0 || x > scale.image.width || y > scale.image.height) {
      throw new Error(
        `${what} [${x}, ${y}] is outside the ${scale.image.width}x${scale.image.height} screenshot.`,
      );
    }
    return { x: Math.round(x * scale.x), y: Math.round(y * scale.y) };
  };

  /** Why the user wants Claude to stop, if they do. */
  const interruption = async () => {
    const stopAt = control.stopAt();
    if (stopAt > seenStop) {
      seenStop = stopAt;
      return `${COMPUTER_CONTROL_STOPPED_MARKER} The user pressed Stop. Do not touch the computer again; end your turn and tell them where you stopped.`;
    }
    if (control.approvalPending?.()) {
      return "VZN is showing the user an approval card. The mouse and keyboard stay locked until they answer it; never try to answer it yourself. Wait, then look again.";
    }
    const takeoverAt = control.takeoverAt?.() ?? 0;
    if (takeoverAt <= seenTakeover) return undefined;
    seenTakeover = takeoverAt;
    if (ownEscape && takeoverAt >= ownEscape.from && takeoverAt <= ownEscape.until) {
      return undefined;
    }
    return `${COMPUTER_CONTROL_PAUSED_MARKER} The user pressed Esc and took over. Stop, tell them where you got to, and ask before you use the mouse or keyboard again.`;
  };

  const pressKey = async (combo: string) => {
    if (!/\besc(ape)?\b/i.test(combo)) return driver.key(combo);
    const from = Date.now();
    ownEscape = { from, until: from + OWN_ESCAPE_MS };
    await driver.key(combo);
    ownEscape = { from, until: Date.now() + OWN_ESCAPE_MS };
  };

  const runStep = async (step: Step) => {
    const at = await toScreen(step.coordinate, step.action);
    const click = CLICKS[step.action];
    if (click !== undefined) {
      if (at !== undefined) await driver.move(at);
      await driver.click(click[0], click[1], step.modifiers);
      return;
    }
    switch (step.action) {
      case "move":
        if (at === undefined) throw new Error("move needs a coordinate.");
        return driver.move(at);
      case "drag": {
        const to = await toScreen(step.to, "drag to");
        if (at === undefined || to === undefined) throw new Error("drag needs coordinate and to.");
        return driver.drag(at, to);
      }
      case "scroll": {
        const direction = step.direction ?? "down";
        if (!["up", "down", "left", "right"].includes(direction)) {
          throw new Error(`Unknown scroll direction "${direction}".`);
        }
        if (at !== undefined) await driver.move(at);
        return driver.scroll(
          direction as ScrollDirection,
          Math.max(1, Math.round(step.amount ?? 5)),
        );
      }
      case "type":
      case "paste":
      case "key":
        if (step.text === undefined || step.text === "")
          throw new Error(`${step.action} needs text.`);
        return step.action === "type"
          ? driver.type(step.text)
          : step.action === "paste"
            ? driver.paste(step.text)
            : pressKey(step.text);
      case "wait":
        return driver.sleep(Math.min(MAX_WAIT_MS, Math.max(0, step.ms ?? 1000)));
      default:
        throw new Error(`Unknown step "${step.action}".`);
    }
  };

  const screenshot = async (region?: Rect): Promise<ReadonlyArray<McpContent>> => {
    const scale = await screenScale();
    const shot = await driver.capture(
      region === undefined ? scale.image : fitForModel(region.width, region.height),
      region,
    );
    return [{ type: "image", data: shot.data, mimeType: "image/jpeg" }];
  };

  const describeScreen = async () => {
    const size = imageSize ?? (await screenScale()).image;
    const front = await driver.frontWindow().catch(() => undefined);
    return `Screenshot ${size.width}x${size.height}.${front ? ` Front window: ${front}.` : ""}`;
  };

  const computer = async (args: Readonly<Record<string, unknown>>): Promise<McpToolResult> => {
    const steps = Array.isArray(args.steps) ? (args.steps as ReadonlyArray<Step>) : [];
    if (steps.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps in one call.`);
    const lines: Array<string> = [];
    // Looking shows the bar too, so the approval for the first click can be answered on it.
    if (steps.length === 0) control.activity(false);
    if (steps.length > 0) {
      control.activity(true);
      try {
        for (const [index, step] of steps.entries()) {
          const stop = await interruption();
          if (stop !== undefined) {
            return { content: [text(`Did ${index} of ${steps.length} steps. ${stop}`)] };
          }
          try {
            await runStep(step);
          } catch (error) {
            lines.push(
              `Step ${index + 1} (${step.action}) failed: ${error instanceof Error ? error.message : String(error)}. Later steps did not run.`,
            );
            break;
          }
        }
      } finally {
        control.activity(false);
      }
      if (lines.length === 0) lines.push(`Did ${steps.length} of ${steps.length} steps.`);
    }
    if (args.screenshot === false) return { content: [text(lines.join(" ") || "Nothing to do.")] };
    const settle = typeof args.settle_ms === "number" ? args.settle_ms : DEFAULT_SETTLE_MS;
    if (steps.length > 0) await driver.sleep(Math.min(MAX_WAIT_MS, Math.max(0, settle)));
    const image = await screenshot();
    lines.push(await describeScreen());
    return { content: [text(lines.join(" ")), ...image] };
  };

  const zoom = async (args: Readonly<Record<string, unknown>>): Promise<McpToolResult> => {
    const region = Array.isArray(args.region) ? (args.region as ReadonlyArray<number>) : [];
    const from = await toScreen(region.slice(0, 2), "region start");
    const to = await toScreen(region.slice(2, 4), "region end");
    if (from === undefined || to === undefined) throw new Error("region needs [x1, y1, x2, y2].");
    const rect = {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.max(1, Math.abs(to.x - from.x)),
      height: Math.max(1, Math.abs(to.y - from.y)),
    };
    return {
      content: [
        text("Zoomed view, for reading only: click with full-screenshot coordinates."),
        ...(await screenshot(rect)),
      ],
    };
  };

  const apps = async (args: Readonly<Record<string, unknown>>): Promise<McpToolResult> => {
    const action = stringArg(args, "action");
    const name = stringArg(args, "name")?.trim();
    if (action === "list") {
      const titles = (await driver.windows()).filter((title) => title.trim() !== "");
      return { content: [text(titles.length === 0 ? "No titled windows." : titles.join("\n"))] };
    }
    if (!name) throw new Error(`apps ${action} needs a name.`);
    const stop = await interruption();
    if (stop !== undefined) return { content: [text(stop)] };
    control.activity(true);
    try {
      if (action === "open") {
        await driver.openApp(name);
        return {
          content: [text(`Asked the system to open ${name}. Take a screenshot to see it.`)],
        };
      }
      if (action === "focus") {
        return {
          content: [
            text(
              (await driver.focusWindow(name))
                ? `Brought "${name}" to the front.`
                : `No window title contains "${name}". Use apps list.`,
            ),
          ],
        };
      }
      throw new Error(`Unknown apps action "${action}".`);
    } finally {
      control.activity(false);
    }
  };

  return {
    call: (name: string, args: Readonly<Record<string, unknown>>) => {
      switch (name) {
        case "computer":
          return computer(args);
        case "zoom":
          return zoom(args);
        case "apps":
          return apps(args);
        case "confirm": {
          // VZN's hooks ask the user before this runs; running means they allowed it.
          const action = stringArg(args, "action")?.trim();
          if (!action) return Promise.reject(new Error("confirm needs an action."));
          return Promise.resolve({
            content: [
              text(
                `The user allowed: ${action}. Do exactly that, and confirm again before any other send, payment or delete.`,
              ),
            ],
          });
        }
        default:
          return Promise.reject(new Error(`Unknown tool ${name}.`));
      }
    },
  };
}
