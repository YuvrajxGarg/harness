import { EnvironmentId, RunId } from "@t3tools/contracts";
import type { LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import "~/index.css";

import { act, fakeTimers, render } from "../../../../test/render";
import { MessagesTimeline } from "../../chat/MessagesTimeline";
import { setVznPrefs } from "../vznPrefs";
import { LiveVerbStatus } from "./LiveVerbStatus";
import { PixelIcon } from "./PixelIcon";
import { PIXEL_ACTIVITIES, WORD_HOLD_MS } from "./pixelActivities";
import { pixelAnimation, PIXEL_ANIMATION_IDS } from "./pixelAnimations";
import { pixelEngineState } from "./pixelEngine";

type Entry = ComponentProps<typeof MessagesTimeline>["timelineEntries"][number];

const RUN_ID = RunId.make("run-1");
// Nothing has elapsed, so the word cannot change during a test that is not about it.
const NOT_YET = "2999-01-01T00:00:00.000Z";
const CREATED_AT = "2026-03-17T19:12:28.000Z";
const threadKey = () => `environment-local:${Math.random().toString(36).slice(2)}`;

async function setPrefs(patch: Parameters<typeof setVznPrefs>[0]) {
  onTestFinished(() => setVznPrefs({ pixelAnimations: true, motion: "full" }));
  await act(async () => setVznPrefs(patch));
}

function chat(
  entries: ReadonlyArray<Entry>,
  startedAt = NOT_YET,
  routeThreadKey = threadKey(),
  extra: Partial<ComponentProps<typeof MessagesTimeline>> = {},
) {
  return (
    <MessagesTimeline
      timelineEntries={entries as Entry[]}
      isWorking
      activeTurnStartedAt={startedAt}
      listRef={createRef<LegendListRef | null>()}
      latestRun={{ runId: RUN_ID, status: "running", startedAt, completedAt: null }}
      turnDiffSummaries={[]}
      runs={[]}
      routeThreadKey={routeThreadKey}
      onOpenThread={() => {}}
      onForkFromRun={async () => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={EnvironmentId.make("environment-local")}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={null}
      onAnchorReady={() => {}}
      onAnchorSizeChanged={() => {}}
      contentInsetEndAdjustment={0}
      emptyPlaceholderInset={0}
      liveFollowEnabled
      onIsAtEndChange={() => {}}
      {...extra}
    />
  );
}

function box() {
  const container = document.createElement("div");
  container.style.cssText = "height: 600px; width: 800px; display: flex; flex-direction: column;";
  return container;
}

const work = (fields: Record<string, unknown>): Entry =>
  ({
    id: "tool-1",
    kind: "work",
    createdAt: CREATED_AT,
    entry: { id: "tool-1", createdAt: CREATED_AT, tone: "tool", runId: RUN_ID, ...fields },
  }) as Entry;

const pixels = (root: ParentNode) => [...root.querySelectorAll("[data-pixel-animation]")];
const ink = (canvas: Element) => (canvas as HTMLCanvasElement).toDataURL();

it("shows one pixel icon and one steady word while thinking, and reads out only Thinking", async () => {
  const container = box();
  const key = threadKey();
  await using screen = await render(chat([], NOT_YET, key), { container });
  await vi.waitFor(() => expect(pixels(container)).toHaveLength(1));
  const word = container.querySelector("[data-pixel-word]")!;
  const first = word.textContent;
  expect(first).toMatch(/^[A-Z].*\.\.$/);
  expect(word.getAttribute("aria-hidden")).toBe("true");
  expect(word.previousElementSibling?.textContent).toBe("Thinking");
  expect(pixels(container)[0]!.closest("[aria-hidden]")).not.toBeNull();
  await screen.rerender(chat([], NOT_YET, key));
  expect(container.querySelector("[data-pixel-word]")!.textContent).toBe(first);
});

it("changes the word slowly on a long wait", async () => {
  using _timers = fakeTimers();
  vi.setSystemTime(new Date(CREATED_AT));
  const container = box();
  await using _screen = await render(chat([], CREATED_AT), { container });
  await vi.waitFor(() => expect(pixelEngineState().ticking).toBe(true));
  const word = () => container.querySelector("[data-pixel-word]")?.textContent;
  const first = word();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(WORD_HOLD_MS - 1000);
  });
  expect(word()).toBe(first);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(word()).not.toBe(first);
});

it("draws the kind of work beside a live tool's real label", async () => {
  const container = box();
  await using _screen = await render(
    chat([
      work({
        label: "Command",
        itemType: "command_execution",
        command: "pnpm test",
        toolLifecycleStatus: "inProgress",
      }),
    ]),
    { container },
  );
  await vi.waitFor(() => expect(pixels(container)).toHaveLength(1));
  expect(PIXEL_ACTIVITIES.testing.animations).toContain(
    pixels(container)[0]!.getAttribute("data-pixel-animation"),
  );
  expect(container.textContent).toContain("Running pnpm");
  expect(container.querySelector("[data-pixel-word]")).toBeNull();
});

it.each([
  { name: "the app's mono font", monoFont: null },
  // Linux CI has no SF Mono or Menlo; a mono font with other line metrics must not grow the row.
  { name: "a mono font with other line metrics", monoFont: '"Courier New", "PT Mono", monospace' },
])(
  "brings back the plain icon and word when the setting is off, with the row the same height ($name)",
  async ({ monoFont }) => {
    const root = document.documentElement.style;
    if (monoFont !== null) root.setProperty("--font-mono", monoFont);
    using _font = { [Symbol.dispose]: () => root.removeProperty("--font-mono") };
    const container = box();
    const row = () => container.querySelector(".live-activity-focus")!.parentElement!;
    await using _screen = await render(chat([]), { container });
    await vi.waitFor(() => expect(pixels(container)).toHaveLength(1));
    const height = row().getBoundingClientRect().height;
    await setPrefs({ pixelAnimations: false });
    expect(pixels(container)).toEqual([]);
    expect(container.querySelector("[data-pixel-word]")).toBeNull();
    expect(container.querySelector(".lucide-brain")).not.toBeNull();
    expect(row().firstElementChild!.textContent).toBe("Thinking");
    expect(row().getBoundingClientRect().height).toBe(height);
  },
);

it("moves on one clock while visible and stops the clock when nothing runs", async () => {
  await using screen = await render(
    <>
      {PIXEL_ANIMATION_IDS.slice(0, 12).map((id) => (
        <PixelIcon key={id} animation={id} moving />
      ))}
    </>,
  );
  await vi.waitFor(() => expect(pixelEngineState()).toEqual({ running: 12, ticking: true }));
  await screen.unmount();
  expect(pixelEngineState()).toEqual({ running: 0, ticking: false });
});

it("pauses an icon that is scrolled out of sight", async () => {
  const container = document.createElement("div");
  container.style.cssText = "height: 100px; overflow: auto;";
  await using _screen = await render(
    <>
      <div style={{ height: 3000 }} />
      <PixelIcon animation="globe" moving />
    </>,
    { container },
  );
  expect(pixelEngineState().ticking).toBe(false);
  container.scrollTop = 4000;
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  container.scrollTop = 0;
  await vi.waitFor(() => expect(pixelEngineState()).toEqual({ running: 0, ticking: false }));
});

it("holds one still picture when motion is reduced", async () => {
  await using screen = await render(<PixelIcon animation="globe" moving />);
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  await setPrefs({ motion: "reduced" });
  expect(pixelEngineState()).toEqual({ running: 0, ticking: false });
  const held = ink(pixels(screen.container)[0]!);
  await using still = await render(<PixelIcon animation="globe" moving />);
  await vi.waitFor(() => expect(ink(pixels(still.container)[0]!)).toBe(held));
  expect(pixelEngineState().ticking).toBe(false);
});

it("uses whole pixels per cell and never grows past the text beside it", async () => {
  await using screen = await render(
    <div className="text-sm">
      <PixelIcon animation="check" moving />
    </div>,
  );
  const canvas = pixels(screen.container)[0] as HTMLCanvasElement;
  expect(canvas.width % 7).toBe(0);
  expect(canvas.getBoundingClientRect().width).toBe(14);
  expect(pixelAnimation("check").frames.length).toBeGreaterThan(1);
});

it.each([
  ["thinking", "Thinking"],
  ["researching", "Researching"],
  ["writing", "Writing"],
  ["running", "Running"],
  ["delegating", "Coordinating"],
  ["planning", "Planning"],
] as const)("keeps the plain crew word for %s beside its picture", async (verb, plain) => {
  await using screen = await render(
    <LiveVerbStatus verb={verb} seed="run-1">
      <i data-tone />
    </LiveVerbStatus>,
  );
  expect(screen.container.textContent).toBe(plain);
  expect(pixels(screen.container)).toHaveLength(1);
  await setPrefs({ pixelAnimations: false });
  expect(pixels(screen.container)).toEqual([]);
  expect(screen.container.querySelector("[data-tone]")).not.toBeNull();
  expect(screen.container.textContent).toBe(plain);
});

it.each([
  [8, 8],
  [9, 4],
])("moves %i icons with %i steps in a second", async (count, steps) => {
  await using screen = await render(
    <>
      {Array.from({ length: count }, (_, index) => (
        <PixelIcon key={index} animation="orbit" moving />
      ))}
    </>,
  );
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(count));
  const canvas = pixels(screen.container)[0] as HTMLCanvasElement;
  const context = canvas.getContext("2d")!;
  const clear = vi.spyOn(context, "clearRect");
  onTestFinished(() => clear.mockRestore());
  using _timers = fakeTimers();
  await setPrefs({ motion: "reduced" });
  await setPrefs({ motion: "full" });
  clear.mockClear();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(clear).toHaveBeenCalledTimes(steps);
});

const IDLE = { running: 0, ticking: false };

/** The engine's own timers that are still on, whatever the engine says about itself. */
function watchIntervals() {
  const on = new Set<unknown>();
  const start = globalThis.setInterval;
  const stop = globalThis.clearInterval;
  const startSpy = vi.spyOn(globalThis, "setInterval").mockImplementation(((
    handler: () => void,
    delay?: number,
  ) => {
    const id = start(handler, delay);
    if (delay === 125) on.add(id);
    return id;
  }) as never);
  const stopSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: never) => {
    on.delete(id);
    stop(id);
  }) as never);
  onTestFinished(() => {
    startSpy.mockRestore();
    stopSpy.mockRestore();
  });
  return on;
}

const command = (fields: Record<string, unknown>) =>
  work({ label: "Command", itemType: "command_execution", command: "pnpm test", ...fields });

/** An icon that should move, so a still neighbor is proven still and not just not started yet. */
const probe = <PixelIcon animation="orbit" moving />;

it("starts the clock for a live step and stops it when the step, the run or the row ends", async () => {
  const timers = watchIntervals();
  const container = box();
  const key = threadKey();
  const live = [command({ toolLifecycleStatus: "inProgress" })];
  const done = [command({ toolLifecycleStatus: "completed" })];
  await using screen = await render(chat(live, NOT_YET, key), { container });
  await vi.waitFor(() => expect(pixelEngineState()).toEqual({ running: 1, ticking: true }));
  expect(timers.size).toBe(1);
  await screen.rerender(chat(done, NOT_YET, key));
  // The run still works, but this step is over: its picture stays and holds still.
  await vi.waitFor(() => expect(pixelEngineState()).toEqual(IDLE));
  expect(pixels(container)).toHaveLength(1);
  expect(timers.size).toBe(0);
  await screen.rerender(chat(done, NOT_YET, key, { isWorking: false, activeTurnStartedAt: null }));
  expect(pixels(container)).toEqual([]);
  expect(pixelEngineState()).toEqual(IDLE);
  expect(timers.size).toBe(0);
});

it("moves nothing in a finished chat", async () => {
  const timers = watchIntervals();
  const container = box();
  await using _screen = await render(
    <>
      <div style={{ height: 20 }}>{probe}</div>
      {chat(
        [command({ toolLifecycleStatus: "completed" }), command({ toolLifecycleStatus: "failed" })],
        NOT_YET,
        threadKey(),
        { isWorking: false },
      )}
    </>,
    { container },
  );
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  expect(pixels(container)).toHaveLength(1);
  expect(timers.size).toBe(1);
});

it.each(["input", "approval"] as const)(
  "keeps the plain word and icon, and holds still, while a chat waits for the user (%s)",
  async (awaitingUser) => {
    const timers = watchIntervals();
    const container = box();
    await using screen = await render(chat([], NOT_YET, threadKey(), { awaitingUser }), {
      container,
    });
    await expect.element(screen.getByText("Thinking").first()).toBeInTheDocument();
    expect(container.querySelector("[data-pixel-word]")).toBeNull();
    expect(pixels(container)).toEqual([]);
    expect(container.querySelector(".lucide-brain")).not.toBeNull();
    expect(container.querySelector(".live-activity-focus")).toBeNull();
    expect(pixelEngineState()).toEqual(IDLE);
    expect(timers.size).toBe(0);
  },
);

it("holds a running tool still while the user is being asked", async () => {
  const container = box();
  const key = threadKey();
  const live = [command({ toolLifecycleStatus: "inProgress" })];
  await using screen = await render(chat(live, NOT_YET, key), { container });
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  await screen.rerender(chat(live, NOT_YET, key, { awaitingUser: "input" }));
  await vi.waitFor(() => expect(pixelEngineState()).toEqual(IDLE));
});

it("stops the clock and the word when the window is hidden, and starts again", async () => {
  const timers = watchIntervals();
  const container = box();
  await using _screen = await render(chat([]), { container });
  await vi.waitFor(() => expect(timers.size).toBe(1));
  const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  onTestFinished(() => state.mockRestore());
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pixelEngineState()).toEqual(IDLE);
  expect(timers.size).toBe(0);
  state.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pixelEngineState()).toEqual({ running: 1, ticking: true });
});

it("runs no timer for a live chat scrolled out of view", async () => {
  const timers = watchIntervals();
  const container = document.createElement("div");
  container.style.cssText = "height: 100px; overflow: auto;";
  await using _screen = await render(
    <>
      <div style={{ height: 40 }}>{probe}</div>
      <div style={{ height: 3000 }} />
      <div style={{ height: 400, display: "flex", flexDirection: "column" }}>{chat([])}</div>
    </>,
    { container },
  );
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  container.scrollTop = 4000;
  await vi.waitFor(() => {
    const moving = pixels(container).filter(
      (icon) =>
        (icon as HTMLElement).style.getPropertyValue("--visible-animation-state") === "running",
    );
    expect(moving).toHaveLength(1);
    expect(moving[0]!.getAttribute("data-pixel-hue")).not.toBeNull();
    expect(pixelEngineState().running).toBe(1);
  });
  container.scrollTop = 1500;
  await vi.waitFor(() => expect(pixelEngineState()).toEqual(IDLE));
  expect(timers.size).toBe(0);
});

it("keeps a still icon off the clock", async () => {
  await using screen = await render(
    <>
      {probe}
      <PixelIcon animation="globe" moving={false} />
    </>,
  );
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  expect(pixels(screen.container)).toHaveLength(2);
});

it("gives each thinking step its own steady picture", async () => {
  const container = box();
  const key = threadKey();
  const name = () => pixels(container)[0]?.getAttribute("data-pixel-animation");
  const steps = Array.from({ length: 8 }, (_, index) => ({
    id: `said-${index}`,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: `said-${index}`,
      role: "user",
      text: `Step ${index}`,
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
    },
  })) as unknown as Entry[];
  await using screen = await render(chat([], NOT_YET, key), { container });
  const seen = new Set<unknown>();
  for (let count = 1; count <= steps.length; count += 1) {
    await screen.rerender(chat(steps.slice(0, count), NOT_YET, key));
    await vi.waitFor(() => expect(pixels(container)).toHaveLength(1));
    const shown = name();
    await screen.rerender(chat(steps.slice(0, count), NOT_YET, key));
    expect(name()).toBe(shown);
    seen.add(shown);
  }
  expect(seen.size).toBeGreaterThan(2);
});
