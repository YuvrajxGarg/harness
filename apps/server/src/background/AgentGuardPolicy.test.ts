import type { AgentGuardInputs } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import {
  acknowledgeAgentGuards,
  initialAgentGuardState,
  stepAgentGuards,
  type AgentGuardAction,
  type AgentGuardState,
} from "./AgentGuardPolicy.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const calm: AgentGuardInputs = {
  batteryPercent: 80,
  onBattery: "false",
  lidClosed: "true",
  thermalState: "nominal",
  online: "true",
};

/** Drives the policy with a fake clock: each step names the time and the inputs at it. */
function run(
  steps: ReadonlyArray<readonly [number, Partial<AgentGuardInputs>]>,
  start: AgentGuardState = initialAgentGuardState,
) {
  let state = start;
  const log: Array<{ readonly at: number; readonly action: AgentGuardAction }> = [];
  for (const [at, inputs] of steps) {
    const next = stepAgentGuards(state, { ...calm, ...inputs }, at);
    state = next.state;
    for (const action of next.actions) log.push({ at, action });
  }
  return { state, log };
}

const summary = (log: ReturnType<typeof run>["log"]) =>
  log.map(({ at, action }) => {
    switch (action.type) {
      case "trip":
        return `${at} trip ${action.reason} ${action.pause ? "pause" : "tell"}`;
      case "clear":
        return `${at} clear ${action.reason} ${action.resume ? "resume" : "wait"}`;
      default:
        return `${at} ${action.type} ${action.reason}`;
    }
  });

describe("battery guard", () => {
  it("pauses at 25% on battery and resumes once charging reaches 30%", () => {
    const { log } = run([
      [0, { onBattery: "true", batteryPercent: 26 }],
      [1, { onBattery: "true", batteryPercent: 25 }],
      [2, { onBattery: "true", batteryPercent: 24 }],
      [3, { onBattery: "false", batteryPercent: 28 }],
      [4, { onBattery: "false", batteryPercent: 30 }],
    ]);
    expect(summary(log)).toEqual(["1 trip battery pause", "4 clear battery resume"]);
    expect(log[0]?.action).toMatchObject({ detail: "Battery at 25%" });
  });

  it("only tells with the lid open, and pauses when the lid then closes", () => {
    const { log } = run([
      [0, { onBattery: "true", batteryPercent: 20, lidClosed: "false" }],
      [1, { onBattery: "true", batteryPercent: 20, lidClosed: "false" }],
      [2, { onBattery: "true", batteryPercent: 20, lidClosed: "true" }],
    ]);
    expect(summary(log)).toEqual(["0 trip battery tell", "2 trip battery pause"]);
  });

  it("asks for sleep once at 7% with the lid closed; the helper acts on it later", () => {
    const { log } = run([
      [0, { onBattery: "true", batteryPercent: 7 }],
      [1, { onBattery: "true", batteryPercent: 6 }],
    ]);
    expect(summary(log)).toEqual(["0 trip battery pause", "0 sleep-requested battery"]);
  });

  it("does not ask for sleep at 7% with the lid open", () => {
    const { log } = run([[0, { onBattery: "true", batteryPercent: 5, lidClosed: "false" }]]);
    expect(summary(log)).toEqual(["0 trip battery tell"]);
  });

  it("ignores a missing battery reading", () => {
    const { log } = run([[0, { onBattery: "true", batteryPercent: null }]]);
    expect(log).toEqual([]);
  });
});

describe("heat guard", () => {
  it("pauses after a minute hot and resumes after five minutes cool", () => {
    const { log } = run([
      [0, { thermalState: "serious" }],
      [59 * SECOND, { thermalState: "serious" }],
      [60 * SECOND, { thermalState: "serious" }],
      [2 * MINUTE, { thermalState: "fair" }],
      [2 * MINUTE + 4 * MINUTE + 59 * SECOND, { thermalState: "nominal" }],
      [7 * MINUTE, { thermalState: "nominal" }],
    ]);
    expect(summary(log)).toEqual([
      `${60 * SECOND} trip heat pause`,
      `${7 * MINUTE} clear heat resume`,
    ]);
  });

  it("starts the cool-down over when it heats up again", () => {
    const { log } = run([
      [0, { thermalState: "serious" }],
      [MINUTE, { thermalState: "serious" }],
      [2 * MINUTE, { thermalState: "nominal" }],
      [5 * MINUTE, { thermalState: "serious" }],
      [6 * MINUTE, { thermalState: "nominal" }],
      [10 * MINUTE, { thermalState: "nominal" }],
      [11 * MINUTE, { thermalState: "nominal" }],
    ]);
    expect(summary(log)).toEqual([`${MINUTE} trip heat pause`, `${11 * MINUTE} clear heat resume`]);
  });

  it("resumes by itself at most twice a night, then waits for a person", () => {
    const cycle = (start: number) =>
      [
        [start, { thermalState: "serious" }],
        [start + MINUTE, { thermalState: "serious" }],
        [start + 2 * MINUTE, { thermalState: "nominal" }],
        [start + 7 * MINUTE, { thermalState: "nominal" }],
      ] as const;
    const { log } = run([...cycle(0), ...cycle(HOUR), ...cycle(2 * HOUR)]);
    expect(summary(log).filter((line) => line.includes("clear"))).toEqual([
      `${7 * MINUTE} clear heat resume`,
      `${HOUR + 7 * MINUTE} clear heat resume`,
      `${2 * HOUR + 7 * MINUTE} clear heat wait`,
    ]);
  });

  it("lets the Mac sleep when it is still hot 30 minutes after pausing", () => {
    const { log } = run([
      [0, { thermalState: "serious" }],
      [MINUTE, { thermalState: "serious" }],
      [30 * MINUTE, { thermalState: "serious" }],
      [31 * MINUTE, { thermalState: "serious" }],
      [40 * MINUTE, { thermalState: "serious" }],
    ]);
    expect(summary(log)).toEqual([`${MINUTE} trip heat pause`, `${31 * MINUTE} release-hold heat`]);
  });

  it("pauses and asks for sleep at once when critical", () => {
    const { log } = run([[0, { thermalState: "critical" }]]);
    expect(summary(log)).toEqual(["0 sleep-requested heat", "0 trip heat pause"]);
  });

  it("lets a closed Mac sleep after a minute without heat data", () => {
    const { log } = run([
      [0, { thermalState: "unknown" }],
      [MINUTE, { thermalState: "unknown" }],
      [2 * MINUTE, { thermalState: "unknown" }],
    ]);
    expect(summary(log)).toEqual([`${MINUTE} release-hold heat`]);
  });
});

describe("network guard", () => {
  it("pauses after two minutes offline, lets the Mac sleep at 30, resumes after a minute online", () => {
    const { log } = run([
      [0, { online: "false" }],
      [MINUTE, { online: "false" }],
      [2 * MINUTE, { online: "false" }],
      [30 * MINUTE, { online: "false" }],
      [31 * MINUTE, { online: "true" }],
      [31 * MINUTE + 59 * SECOND, { online: "true" }],
      [32 * MINUTE, { online: "true" }],
    ]);
    expect(summary(log)).toEqual([
      `${2 * MINUTE} trip network pause`,
      `${30 * MINUTE} release-hold network`,
      `${32 * MINUTE} clear network resume`,
    ]);
    expect(log[0]?.action).toMatchObject({ detail: "Wi-Fi lost" });
    expect(log[2]?.action).toMatchObject({ detail: "Wi-Fi back" });
  });

  it("does not trip on a short drop", () => {
    const { log } = run([
      [0, { online: "false" }],
      [MINUTE, { online: "true" }],
      [2 * MINUTE, { online: "false" }],
      [3 * MINUTE, { online: "false" }],
    ]);
    expect(log).toEqual([]);
  });

  it("does not count an unknown reading as offline", () => {
    const { log } = run([
      [0, { online: "unknown" }],
      [10 * MINUTE, { online: "unknown" }],
    ]);
    expect(log).toEqual([]);
  });
});

describe("guards together", () => {
  it("a person's resume keeps a still-tripped guard from pausing again", () => {
    const tripped = run([[0, { onBattery: "true", batteryPercent: 20, lidClosed: "false" }]]);
    const { log } = run(
      [
        [1, { onBattery: "true", batteryPercent: 20, lidClosed: "true" }],
        [2, { onBattery: "true", batteryPercent: 19, lidClosed: "true" }],
      ],
      acknowledgeAgentGuards(tripped.state),
    );
    expect(log).toEqual([]);
  });

  it("trips each guard on its own", () => {
    const { log } = run([
      [0, { onBattery: "true", batteryPercent: 20, thermalState: "serious", online: "false" }],
      [
        2 * MINUTE,
        { onBattery: "true", batteryPercent: 20, thermalState: "serious", online: "false" },
      ],
    ]);
    expect(summary(log)).toEqual([
      "0 trip battery pause",
      `${2 * MINUTE} trip heat pause`,
      `${2 * MINUTE} trip network pause`,
    ]);
  });
});

const HOUR = 60 * MINUTE;
