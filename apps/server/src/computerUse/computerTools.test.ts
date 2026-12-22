import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { fitForModel, makeComputerTools, type DesktopDriver, type Point } from "./computerTools.ts";
import { parseKeyCombo } from "./keys.ts";
import type { AppControls, ScreenState } from "./macControls.ts";

const FakeKey = { LeftCmd: 0, LeftShift: 1, T: 2, Return: 3, Num1: 4, Comma: 5 };

function fakeDesktop(screen = { width: 2560, height: 1440 }, controls?: AppControls) {
  const log: Array<string> = [];
  let cursor: Point = { x: 0, y: 0 };
  const stop = { at: 0 };
  const driver: DesktopDriver = {
    screenSize: async () => screen,
    cursor: async () => cursor,
    move: async (to) => {
      cursor = to;
      log.push(`move ${to.x},${to.y}`);
    },
    click: async (button, count, modifiers) => {
      log.push(`click ${button} x${count}${modifiers ? ` +${modifiers}` : ""}`);
    },
    drag: async (from, to) => {
      cursor = to;
      log.push(`drag ${from.x},${from.y} ${to.x},${to.y}`);
    },
    scroll: async (direction, amount) => {
      log.push(`scroll ${direction} ${amount}`);
    },
    key: async (combo) => {
      log.push(`key ${combo}`);
    },
    type: async (text) => {
      log.push(`type ${text}`);
    },
    paste: async (text) => {
      log.push(`paste ${text}`);
    },
    capture: async (size, region) => {
      log.push(
        `capture ${size.width}x${size.height}${region ? ` at ${region.x},${region.y}` : ""}`,
      );
      return { data: "jpeg", ...size };
    },
    frontWindow: async () => "Premiere Pro",
    windows: async () => ["Premiere Pro", "WhatsApp", ""],
    focusWindow: async (title) => title === "WhatsApp",
    openApp: async (name) => {
      log.push(`open ${name}`);
    },
    sleep: async () => undefined,
  };
  const activity: Array<boolean> = [];
  const takeover = { at: 0 };
  const approval = { pending: false };
  const tools = makeComputerTools(
    driver,
    {
      stopAt: () => stop.at,
      activity: (acting) => activity.push(acting),
      takeoverAt: () => takeover.at,
      approvalPending: () => approval.pending,
    },
    controls,
  );
  return {
    tools,
    log,
    stop,
    activity,
    takeover,
    approval,
    userMoves: (to: Point) => {
      cursor = to;
    },
  };
}

const CHAT = { id: 1, pid: 10, x: 0, y: 0, width: 1000, height: 800 };

/** A Mac whose Notes app shows a Send button; `refuse` makes the next action fail. */
function fakeMac() {
  const acted: Array<string> = [];
  const state = {
    screen: { windows: [CHAT], frontPid: 10, lastInputAt: 0 } as ScreenState,
    refuse: undefined as string | undefined,
    confirmed: true,
    views: 0,
  };
  const view = () => ({
    view: `v${++state.views}`,
    app: "Notes",
    front: false,
    window: "All notes",
    otherWindows: [],
    cut: false,
    nodes: [
      { parent: -1, role: "AXWindow", name: "All notes" },
      { parent: 0, role: "AXButton", name: "Send", actions: ["press"] },
    ],
  });
  const controls: AppControls = {
    read: async () => view(),
    act: async (step) => {
      if (state.refuse) throw new Error(state.refuse);
      acted.push(`${step.view} ${step.action} ${step.control}${step.text ? ` ${step.text}` : ""}`);
      return { confirmed: state.confirmed };
    },
    finish: async () => view(),
    screen: async () => state.screen,
  };
  return { ...fakeDesktop(undefined, controls), acted, state };
}

const textOf = (result: { content: ReadonlyArray<{ type: string; text?: string }> }) =>
  result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");

describe("computer tool", () => {
  it("runs every step in one call and sends one screenshot after the last", async () => {
    const desktop = fakeDesktop();
    const result = await desktop.tools.call("computer", {
      steps: [
        { action: "click", coordinate: [100, 50] },
        { action: "type", text: "render" },
        { action: "key", text: "Return" },
      ],
    });
    // 2560x1440 is sent as 1464x823, so image pixels scale up by about 1.75.
    assert.deepEqual(desktop.log, [
      "move 175,87",
      "click left x1",
      "type render",
      "key Return",
      "capture 1464x823",
    ]);
    assert.include(textOf(result), "Did 3 of 3 steps.");
    assert.include(textOf(result), "Front window: Premiere Pro");
    assert.equal(result.content.at(-1)?.type, "image");
    assert.deepEqual(desktop.activity, [true, false]);
  });

  it("only looks when given no steps, and never says it is acting", async () => {
    const desktop = fakeDesktop();
    await desktop.tools.call("computer", {});
    assert.deepEqual(desktop.log, ["capture 1464x823"]);
    // Looking shows the bar, so an approval can be answered on it, but not as acting.
    assert.deepEqual(desktop.activity, [false]);
  });

  it("keeps going when the user only moves the mouse", async () => {
    const desktop = fakeDesktop();
    await desktop.tools.call("computer", { steps: [{ action: "move", coordinate: [10, 10] }] });
    desktop.userMoves({ x: 900, y: 600 });
    const result = await desktop.tools.call("computer", {
      steps: [{ action: "click", coordinate: [20, 20] }],
    });
    assert.notInclude(textOf(result), "[vzn-computer:paused]");
    assert.include(desktop.log.join("\n"), "click left x1");
  });

  it("pauses when the user presses Esc between calls", async () => {
    const desktop = fakeDesktop();
    await desktop.tools.call("computer", { steps: [{ action: "move", coordinate: [10, 10] }] });
    desktop.takeover.at = 5;
    const result = await desktop.tools.call("computer", {
      steps: [{ action: "click", coordinate: [20, 20] }],
    });
    assert.include(textOf(result), "[vzn-computer:paused]");
    assert.include(textOf(result), "Did 0 of 1 steps.");
    assert.notInclude(desktop.log.join("\n"), "click");
    // One press pauses once: the next call (after the user's go-ahead) runs.
    await desktop.tools.call("computer", { steps: [{ action: "click", coordinate: [20, 20] }] });
    assert.include(desktop.log.join("\n"), "click left x1");
  });

  it("does not take Claude's own Escape press as the user's", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    try {
      const desktop = fakeDesktop();
      await desktop.tools.call("computer", { steps: [{ action: "key", text: "Escape" }] });
      // The watcher saw that press; its time falls inside Claude's own press.
      desktop.takeover.at = 1_000_100;
      const result = await desktop.tools.call("computer", {
        steps: [{ action: "key", text: "a" }],
      });
      assert.notInclude(textOf(result), "[vzn-computer:paused]");
    } finally {
      vi.useRealTimers();
    }
  });

  it("will not click or type while VZN shows an approval card", async () => {
    const desktop = fakeDesktop();
    desktop.approval.pending = true;
    const result = await desktop.tools.call("computer", {
      steps: [{ action: "click", coordinate: [20, 20] }],
    });
    assert.include(textOf(result), "approval card");
    assert.notInclude(desktop.log.join("\n"), "click");
  });

  it("reports what the user allowed when a confirm runs", async () => {
    const desktop = fakeDesktop();
    const result = await desktop.tools.call("confirm", { action: "Send render.mp4 to Team" });
    assert.include(textOf(result), "The user allowed: Send render.mp4 to Team.");
    assert.deepEqual(desktop.log, []);
  });

  it("stops at the next step after Stop is pressed, once per press", async () => {
    const desktop = fakeDesktop();
    desktop.stop.at = 1;
    const result = await desktop.tools.call("computer", { steps: [{ action: "key", text: "a" }] });
    assert.include(textOf(result), "[vzn-computer:stopped]");
    const again = await desktop.tools.call("computer", { steps: [{ action: "key", text: "a" }] });
    assert.include(textOf(again), "Did 1 of 1 steps.");
  });

  it("reports a failed step, skips the rest and still shows the screen", async () => {
    const desktop = fakeDesktop();
    const result = await desktop.tools.call("computer", {
      steps: [
        { action: "click", coordinate: [5000, 10] },
        { action: "key", text: "Return" },
      ],
    });
    assert.include(textOf(result), "Step 1 (click) failed");
    assert.notInclude(desktop.log.join("\n"), "key Return");
    assert.equal(result.content.at(-1)?.type, "image");
  });

  it("zooms into a region at full detail", async () => {
    const desktop = fakeDesktop();
    const result = await desktop.tools.call("zoom", { region: [0, 0, 100, 50] });
    assert.include(desktop.log.at(-1) ?? "", "at 0,0");
    assert.include(textOf(result), "for reading only");
  });

  it("opens apps, finds windows and lists only titled ones", async () => {
    const desktop = fakeDesktop();
    await desktop.tools.call("apps", { action: "open", name: "Adobe Premiere Pro 2025" });
    assert.include(desktop.log, "open Adobe Premiere Pro 2025");
    assert.include(
      textOf(await desktop.tools.call("apps", { action: "focus", name: "WhatsApp" })),
      "front",
    );
    assert.equal(
      textOf(await desktop.tools.call("apps", { action: "list" })),
      "Premiere Pro\nWhatsApp",
    );
  });
});

describe("app controls", () => {
  it("are offered only where VZN can read them", async () => {
    const names = (tools: ReadonlyArray<{ name: string }>) => tools.map((tool) => tool.name);
    assert.includeMembers(names(fakeMac().tools.tools), ["controls", "press"]);
    assert.notInclude(names(fakeDesktop().tools.tools), "press");
  });

  it("press by number without the mouse, then list the app again", async () => {
    const mac = fakeMac();
    assert.include(textOf(await mac.tools.call("controls", {})), '[1] button "Send"');
    const result = textOf(
      await mac.tools.call("press", {
        view: "v1",
        steps: [{ control: 2, action: "set_text", text: "hi" }, { control: 1 }],
      }),
    );
    assert.deepEqual(mac.acted, ["v1 set_text 2 hi", "v1 press 1"]);
    assert.include(result, "Did 2 of 2 steps.");
    assert.include(result, "View v2: Notes (in the background)");
    assert.deepEqual(mac.log, []);
    assert.deepEqual(mac.activity, [false, true, false]);
  });

  it("stop at a refused step, and at a press the app has not answered", async () => {
    const mac = fakeMac();
    const steps = [{ control: 1 }, { control: 1 }];
    mac.state.confirmed = false;
    const waiting = textOf(await mac.tools.call("press", { view: "v1", steps }));
    assert.include(waiting, "Did 1 of 2 steps.");
    assert.include(waiting, "has not answered");
    mac.state.refuse = "Notes changed since you read it.";
    const refused = textOf(await mac.tools.call("press", { view: "v1", steps }));
    assert.include(refused, "Did 0 of 2 steps.");
    assert.include(refused, "Notes changed since you read it.");
    assert.include(refused, "View v2");
  });

  it("stay locked after Esc and Stop, and while an approval card shows", async () => {
    const mac = fakeMac();
    const press = async () =>
      textOf(await mac.tools.call("press", { view: "v1", steps: [{ control: 1 }] }));
    mac.approval.pending = true;
    assert.include(await press(), "approval card");
    mac.approval.pending = false;
    mac.takeover.at = 5;
    assert.include(await press(), "[vzn-computer:paused]");
    mac.stop.at = 5;
    assert.include(await press(), "[vzn-computer:stopped]");
    assert.deepEqual(mac.acted, []);
  });
});

describe("outdated screenshots", () => {
  const click = { steps: [{ action: "click", coordinate: [20, 20] }] };
  const clicked = (mac: ReturnType<typeof fakeMac>) => mac.log.includes("click left x1");

  it("allow a click while the same window is there, whatever happens elsewhere", async () => {
    const mac = fakeMac();
    await mac.tools.call("computer", {});
    const elsewhere = { id: 2, pid: 20, x: 1500, y: 0, width: 500, height: 500 };
    mac.state.screen = { ...mac.state.screen, windows: [elsewhere, CHAT] };
    await mac.tools.call("computer", click);
    assert.isTrue(clicked(mac));
  });

  it.each<[string, (mac: ReturnType<typeof fakeMac>) => unknown]>([
    [
      "another window covers the point",
      (mac) => {
        mac.state.screen = { ...mac.state.screen, windows: [{ ...CHAT, id: 3, pid: 30 }, CHAT] };
      },
    ],
    [
      "the window moved",
      (mac) => {
        mac.state.screen = { ...mac.state.screen, windows: [{ ...CHAT, x: 10 }] };
      },
    ],
    [
      "the user used that app, even when macOS dates it a little early",
      (mac) => {
        mac.state.screen = { ...mac.state.screen, lastInputAt: 999_700 };
      },
    ],
    [
      "Claude acted without looking again",
      (mac) => mac.tools.call("press", { view: "v1", steps: [{ control: 1 }] }),
    ],
  ])("refuse the click once %s, and show the screen", async (_, change) => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    try {
      const mac = fakeMac();
      await mac.tools.call("computer", {});
      await change(mac);
      const result = await mac.tools.call("computer", click);
      assert.include(textOf(result), "nothing was clicked");
      assert.equal(result.content.at(-1)?.type, "image");
      assert.isFalse(clicked(mac));
      // The refusal's own screenshot is a fresh look.
      mac.state.screen = { ...mac.state.screen, lastInputAt: 0 };
      await mac.tools.call("computer", click);
      assert.isTrue(clicked(mac));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("fitForModel", () => {
  it("keeps small screens as they are and shrinks large ones under Claude's limits", () => {
    assert.deepEqual(fitForModel(1280, 800), { width: 1280, height: 800 });
    const large = fitForModel(3840, 2160);
    assert.isAtMost(large.width, 1568);
    assert.isAtMost(large.width * large.height, 1.15 * 1024 * 1024);
  });
});

describe("parseKeyCombo", () => {
  it("reads combinations, aliases, digits and punctuation", () => {
    assert.deepEqual(parseKeyCombo("cmd+shift+t", FakeKey), [
      FakeKey.LeftCmd,
      FakeKey.LeftShift,
      FakeKey.T,
    ]);
    assert.deepEqual(parseKeyCombo("Enter", FakeKey), [FakeKey.Return]);
    assert.deepEqual(parseKeyCombo("cmd+1", FakeKey), [FakeKey.LeftCmd, FakeKey.Num1]);
    assert.deepEqual(parseKeyCombo("cmd+,", FakeKey), [FakeKey.LeftCmd, FakeKey.Comma]);
  });

  it("names the key it does not know", () => {
    assert.throws(() => parseKeyCombo("hyper+x", FakeKey), /Unknown key "hyper"/);
  });
});
