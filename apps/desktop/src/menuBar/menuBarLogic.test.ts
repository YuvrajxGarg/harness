import { describe, expect, it } from "vite-plus/test";

import { menuBarAction, popoverBounds, POPOVER_WIDTH } from "./menuBarLogic.ts";

const screen = { x: 0, y: 25, width: 1440, height: 875 };

describe("popoverBounds", () => {
  it("hangs under the icon and stays on the screen", () => {
    expect(popoverBounds({ x: 700, y: 0, width: 24, height: 24 }, screen, 500)).toEqual({
      x: 712 - POPOVER_WIDTH / 2,
      y: 29,
      width: POPOVER_WIDTH,
      height: 500,
    });
    const atTheEdge = popoverBounds({ x: 1420, y: 0, width: 20, height: 24 }, screen, 5_000);
    expect(atTheEdge.x + atTheEdge.width).toBeLessThanOrEqual(1440);
    expect(atTheEdge.height).toBe(screen.height - 8);
  });
});

describe("menuBarAction", () => {
  it("passes on only the fields an action has", () => {
    expect(menuBarAction({ type: "pause", threadId: "t", extra: true })).toEqual({
      type: "pause",
      threadId: "t",
    });
    expect(menuBarAction({ type: "stay-awake", minutes: null })).toEqual({
      type: "stay-awake",
      minutes: null,
    });
    expect(menuBarAction({ type: "answer", key: "k", decision: "accept" })).toEqual({
      type: "answer",
      key: "k",
      decision: "accept",
    });
    for (const bad of [
      null,
      "pause",
      { type: "run" },
      { type: "pause", threadId: 4 },
      { type: "stay-awake", minutes: "60" },
      { type: "keep-awake", enabled: "yes" },
      { type: "answer", key: "k", decision: "acceptForSession" },
      { type: "open", thread: { threadId: "t" } },
    ]) {
      expect(menuBarAction(bad)).toBeNull();
    }
  });
});
