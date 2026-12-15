import { describe, expect, it } from "vite-plus/test";

import { healthTiles, minutesUntilSeven, parseStayAwakeMinutes } from "./hostModel";

describe("healthTiles", () => {
  it("shows the readings and flags a low battery, heat and no network", () => {
    const tiles = healthTiles({
      batteryPercent: 22,
      onBattery: "true",
      lidClosed: "true",
      thermalState: "serious",
      online: "false",
    });
    expect(tiles.map((tile) => [tile.key, tile.tone])).toEqual([
      ["battery", "warning"],
      ["heat", "warning"],
      ["lid", "plain"],
      ["network", "warning"],
    ]);
    expect(tiles[0]?.value).toBe("22%");
  });
});

describe("minutesUntilSeven", () => {
  it("counts to the next 07:00 only within the 8-hour limit", () => {
    expect(minutesUntilSeven(new Date(2026, 11, 3, 23, 40))).toBe(440);
    expect(minutesUntilSeven(new Date(2026, 11, 4, 6, 59))).toBe(1);
    expect(minutesUntilSeven(new Date(2026, 11, 4, 7, 0))).toBeNull();
    expect(minutesUntilSeven(new Date(2026, 11, 4, 14, 0))).toBeNull();
  });
});

describe("parseStayAwakeMinutes", () => {
  it("takes whole minutes up to 8 hours and nothing else", () => {
    expect(parseStayAwakeMinutes(" 45 ")).toBe(45);
    expect(parseStayAwakeMinutes("480")).toBe(480);
    for (const text of ["", "0", "481", "1.5", "-5", "1e2", "an hour"]) {
      expect(parseStayAwakeMinutes(text)).toBeNull();
    }
  });
});
