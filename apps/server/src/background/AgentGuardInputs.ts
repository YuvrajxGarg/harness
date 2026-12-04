// c-ares asks the network's resolvers directly, so the OS cache cannot hide an outage.
import * as NodeDnsPromises from "node:dns/promises";

import type { AgentGuardInputs, BackgroundBooleanState } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";
import * as HostPowerMonitor from "./HostPowerMonitor.ts";

/** What the guards read from the host. Tests provide fixed values. */
export class AgentGuardInputsReader extends Context.Service<
  AgentGuardInputsReader,
  { readonly read: Effect.Effect<AgentGuardInputs> }
>()("t3/background/AgentGuardInputs/AgentGuardInputsReader") {}

/** Reads `pmset -g batt`: "Now drawing from 'Battery Power'" and "… 25%; discharging; …". */
export function parsePmsetBattery(output: string): {
  readonly percent: number | null;
  readonly onBattery: BackgroundBooleanState;
} {
  const percentMatch = /\t?(\d{1,3})%;/.exec(output);
  const percent = percentMatch ? Number(percentMatch[1]) : null;
  const onBattery: BackgroundBooleanState = output.includes("'Battery Power'")
    ? "true"
    : output.includes("'AC Power'")
      ? "false"
      : "unknown";
  return { percent: percent !== null && percent <= 100 ? percent : null, onBattery };
}

/** Reads `ioreg -r -k AppleClamshellState -d 1`; a Mac without a lid prints nothing. */
export function parseClamshell(output: string): BackgroundBooleanState {
  const match = /"AppleClamshellState"\s*=\s*(Yes|No)/.exec(output);
  if (match === null) return "unknown";
  return match[1] === "Yes" ? "true" : "false";
}

// Any well-known name will do; it only shows that a resolver on the network answers.
const ONLINE_PROBE_HOST = "apple.com";
const ONLINE_PROBE_TIMEOUT_MS = 5_000;

const probeOnline: Effect.Effect<BackgroundBooleanState> = Effect.tryPromise({
  try: () =>
    new NodeDnsPromises.Resolver({ timeout: ONLINE_PROBE_TIMEOUT_MS, tries: 1 }).resolve4(
      ONLINE_PROBE_HOST,
    ),
  catch: () => "offline" as const,
}).pipe(
  Effect.as<BackgroundBooleanState>("true"),
  Effect.orElseSucceed((): BackgroundBooleanState => "false"),
  Effect.timeoutOrElse({
    duration: ONLINE_PROBE_TIMEOUT_MS + 1_000,
    orElse: () => Effect.succeed<BackgroundBooleanState>("false"),
  }),
);

export const layer = Layer.effect(
  AgentGuardInputsReader,
  Effect.gen(function* () {
    const platform = yield* HostProcess.Platform;
    const power = yield* HostPowerMonitor.HostPowerMonitor;
    const runner = yield* ProcessRunner.ProcessRunner;
    const runText = (command: string, args: ReadonlyArray<string>) =>
      runner
        .run({
          command,
          args,
          timeout: "5 seconds",
          maxOutputBytes: 64 * 1024,
          outputMode: "truncate",
        })
        .pipe(
          Effect.map((output) => output.stdout),
          Effect.orElseSucceed(() => ""),
        );

    const read = Effect.gen(function* () {
      const snapshot = yield* power.snapshot;
      const [battery, lidClosed, online] = yield* Effect.all(
        [
          platform === "darwin"
            ? Effect.map(runText("pmset", ["-g", "batt"]), parsePmsetBattery)
            : Effect.succeed({ percent: null, onBattery: snapshot.onBattery }),
          platform === "darwin"
            ? Effect.map(
                runText("ioreg", ["-r", "-k", "AppleClamshellState", "-d", "1"]),
                parseClamshell,
              )
            : Effect.succeed<BackgroundBooleanState>("unknown"),
          probeOnline,
        ],
        { concurrency: "unbounded" },
      );
      return {
        batteryPercent: battery.percent,
        onBattery: battery.onBattery === "unknown" ? snapshot.onBattery : battery.onBattery,
        lidClosed,
        // Heat comes from the desktop app; a stale reading counts as none.
        thermalState: snapshot.stale ? "unknown" : snapshot.thermalState,
        online,
      } satisfies AgentGuardInputs;
    });
    return AgentGuardInputsReader.of({ read });
  }),
);
