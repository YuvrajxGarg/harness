import type { DesktopMenuBarAction } from "@t3tools/contracts";

export const POPOVER_WIDTH = 340;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 940;
const GAP = 4;
const EDGE = 8;

interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Under the menu bar icon, centred on it and kept on the screen. */
export function popoverBounds(icon: Rectangle, workArea: Rectangle, height: number): Rectangle {
  const fitted = Math.round(
    Math.min(Math.max(height, MIN_HEIGHT), MAX_HEIGHT, workArea.height - EDGE),
  );
  const centred = icon.x + icon.width / 2 - POPOVER_WIDTH / 2;
  const furthest = workArea.x + workArea.width - POPOVER_WIDTH - EDGE;
  return {
    x: Math.round(Math.max(workArea.x + EDGE, Math.min(centred, furthest))),
    y: Math.round(Math.max(workArea.y, icon.y + icon.height) + GAP),
    width: POPOVER_WIDTH,
    height: fitted,
  };
}

const text = (value: unknown, max = 512): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

/** The popover's message, rebuilt from the fields each action has; null for anything else. */
export function menuBarAction(value: unknown): DesktopMenuBarAction | null {
  if (typeof value !== "object" || value === null) return null;
  const input = value as Record<string, unknown>;
  switch (input.type) {
    case "pause":
    case "resume":
      if (input.threadId === undefined) return { type: input.type };
      return text(input.threadId) ? { type: input.type, threadId: input.threadId } : null;
    case "stay-awake":
      return input.minutes === null || Number.isInteger(input.minutes)
        ? { type: "stay-awake", minutes: input.minutes as number | null }
        : null;
    case "sleep-now":
    case "next-approval":
    case "close":
      return { type: input.type };
    case "keep-awake":
      return typeof input.enabled === "boolean"
        ? { type: "keep-awake", enabled: input.enabled }
        : null;
    case "answer":
      return text(input.key, 2_048) && (input.decision === "accept" || input.decision === "decline")
        ? { type: "answer", key: input.key, decision: input.decision }
        : null;
    case "open": {
      if (input.thread === undefined) return { type: "open" };
      const thread = input.thread as Record<string, unknown> | null;
      return thread && text(thread.environmentId) && text(thread.threadId)
        ? {
            type: "open",
            thread: {
              environmentId: thread.environmentId,
              threadId: thread.threadId,
              title: text(thread.title, 1_000) ? thread.title : "",
            },
          }
        : null;
    }
    default:
      return null;
  }
}
