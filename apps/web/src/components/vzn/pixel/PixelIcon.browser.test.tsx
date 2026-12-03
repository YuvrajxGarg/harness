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
import { WORD_HOLD_MS } from "./pixelActivities";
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

function chat(entries: ReadonlyArray<Entry>, startedAt = NOT_YET, routeThreadKey = threadKey()) {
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
  await vi.waitFor(() =>
    expect(pixels(container).map((icon) => icon.getAttribute("data-pixel-animation"))).toEqual([
      "flask",
    ]),
  );
  expect(container.textContent).toContain("Running pnpm");
  expect(container.querySelector("[data-pixel-word]")).toBeNull();
});

it("brings back the plain icon and word when the setting is off, with the row the same height", async () => {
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
});

it("moves on one clock while visible and stops the clock when nothing runs", async () => {
  await using screen = await render(
    <>
      {PIXEL_ANIMATION_IDS.slice(0, 12).map((id) => (
        <PixelIcon key={id} animation={id} />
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
      <PixelIcon animation="globe" />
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
  await using screen = await render(<PixelIcon animation="globe" />);
  await vi.waitFor(() => expect(pixelEngineState().running).toBe(1));
  await setPrefs({ motion: "reduced" });
  expect(pixelEngineState()).toEqual({ running: 0, ticking: false });
  const held = ink(pixels(screen.container)[0]!);
  await using still = await render(<PixelIcon animation="globe" />);
  await vi.waitFor(() => expect(ink(pixels(still.container)[0]!)).toBe(held));
  expect(pixelEngineState().ticking).toBe(false);
});

it("uses whole pixels per cell and never grows past the text beside it", async () => {
  await using screen = await render(
    <div className="text-sm">
      <PixelIcon animation="check" />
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
        <PixelIcon key={index} animation="orbit" />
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
