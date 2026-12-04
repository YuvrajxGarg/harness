import { describe, expect, it } from "@effect/vitest";

import { parseClamshell, parsePmsetBattery } from "./AgentGuardInputs.ts";

describe("parsePmsetBattery", () => {
  it("reads a discharging battery", () => {
    expect(
      parsePmsetBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t25%; discharging; 2:10 remaining present: true\n",
      ),
    ).toEqual({ percent: 25, onBattery: "true" });
  });

  it("reads a charging battery", () => {
    expect(
      parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t81%; charging; 0:45 remaining present: true\n",
      ),
    ).toEqual({ percent: 81, onBattery: "false" });
  });

  it("knows nothing on a Mac without a battery", () => {
    expect(parsePmsetBattery("Now drawing from 'AC Power'\n")).toEqual({
      percent: null,
      onBattery: "false",
    });
    expect(parsePmsetBattery("")).toEqual({ percent: null, onBattery: "unknown" });
  });
});

describe("parseClamshell", () => {
  it("reads the lid", () => {
    expect(parseClamshell('    | "AppleClamshellState" = Yes\n')).toBe("true");
    expect(parseClamshell('    | "AppleClamshellState" = No\n')).toBe("false");
    expect(parseClamshell("")).toBe("unknown");
  });
});
