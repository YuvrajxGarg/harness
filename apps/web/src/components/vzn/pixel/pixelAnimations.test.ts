import { describe, expect, it } from "vite-plus/test";

import {
  PIXEL_ACTIVITIES,
  PIXEL_ACTIVITY_IDS,
  pixelAnimationFor,
  pixelWord,
  WORD_HOLD_MS,
} from "./pixelActivities";
import { GRID, pixelAnimation, PIXEL_ANIMATION_IDS } from "./pixelAnimations";

const drawn = PIXEL_ANIMATION_IDS.map((id) => ({ id, ...pixelAnimation(id) }));
const key = (frames: ReadonlyArray<Uint8Array>) => frames.map((frame) => frame.join("")).join("|");

describe("pixel animations", () => {
  it("has a large set", () => {
    expect(drawn.length).toBeGreaterThanOrEqual(120);
  });

  it.each(drawn)("$id has valid grids that move", ({ frames, every, still }) => {
    expect(every).toBeGreaterThan(0);
    expect(Number.isInteger(every)).toBe(true);
    expect(still).toBeGreaterThanOrEqual(0);
    expect(still).toBeLessThan(frames.length);
    for (const frame of frames) {
      expect(frame).toHaveLength(GRID * GRID);
      expect(Math.max(...frame)).toBeLessThanOrEqual(4);
    }
    expect(new Set(frames.map((frame) => frame.join(""))).size).toBeGreaterThan(1);
    // A still frame with only a few cells does not read as a picture.
    expect(frames[still]!.filter((shade) => shade > 1).length).toBeGreaterThanOrEqual(5);
  });

  it("gives thinking many pictures and words", () => {
    expect(PIXEL_ACTIVITIES.thinking.animations.length).toBeGreaterThanOrEqual(24);
    expect(PIXEL_ACTIVITIES.thinking.words.length).toBeGreaterThanOrEqual(130);
  });

  it("draws every animation differently, whatever its color", () => {
    expect(new Set(drawn.map(({ frames }) => key(frames))).size).toBe(drawn.length);
    expect(new Set(drawn.map(({ frames, still }) => frames[still]!.join(""))).size).toBe(
      drawn.length,
    );
  });

  it("uses every animation for some activity", () => {
    const used = new Set<string>(
      PIXEL_ACTIVITY_IDS.flatMap((id) => [...PIXEL_ACTIVITIES[id].animations]),
    );
    expect(PIXEL_ANIMATION_IDS.filter((id) => !used.has(id))).toEqual([]);
  });
});

describe("pixel words", () => {
  const words = PIXEL_ACTIVITY_IDS.flatMap((id) => [...PIXEL_ACTIVITIES[id].words]);

  it("has a large pool of short, plain labels", () => {
    expect(new Set(words).size).toBeGreaterThanOrEqual(380);
    for (const word of words) {
      expect(word.length).toBeLessThanOrEqual(24);
      expect(word).toMatch(/^[A-Z][A-Za-z' -]+$/);
    }
  });

  it.each(PIXEL_ACTIVITY_IDS)("%s never repeats a label", (id) => {
    expect(new Set(PIXEL_ACTIVITIES[id].words).size).toBe(PIXEL_ACTIVITIES[id].words.length);
  });

  it("keeps one label until its time is up, then goes through the whole pool", () => {
    const first = pixelWord("thinking", "run-1", 0);
    expect(pixelWord("thinking", "run-1", WORD_HOLD_MS - 1)).toBe(first);
    expect(pixelWord("thinking", "run-1", WORD_HOLD_MS)).not.toBe(first);
    const pool = PIXEL_ACTIVITIES.thinking.words;
    const seen = pool.map((_, step) => pixelWord("thinking", "run-1", step * WORD_HOLD_MS));
    expect(new Set(seen).size).toBe(pool.length);
  });

  it("varies between runs but not for one run", () => {
    const seeds = Array.from({ length: 40 }, (_, index) => `run-${index}`);
    expect(new Set(seeds.map((seed) => pixelWord("thinking", seed, 0))).size).toBeGreaterThan(8);
    expect(new Set(seeds.map((seed) => pixelAnimationFor("thinking", seed))).size).toBeGreaterThan(
      4,
    );
    expect(pixelAnimationFor("thinking", "run-3")).toBe(pixelAnimationFor("thinking", "run-3"));
  });
});
