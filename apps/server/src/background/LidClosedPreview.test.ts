import * as NodeServices from "@effect/platform-node/NodeServices";
import { RunId, ThreadId, type AgentGuardInputs } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentControl from "./AgentControl.ts";
import * as GuardInputs from "./AgentGuardInputs.ts";
import * as AgentGuards from "./AgentGuards.ts";
import * as HostControl from "./HostControl.ts";

const thread = ThreadId.make("thread-working");

/** Everything wrong at once, with the lid closed: every guard has a reason to act. */
const trouble: AgentGuardInputs = {
  batteryPercent: 8,
  onBattery: "true",
  lidClosed: "true",
  thermalState: "critical",
  online: "false",
};

const configLayer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-lid-preview-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

/**
 * Starts the guards and the host controls as the server does, over a working agent on a computer
 * in trouble, after an earlier preview run left the keep-awake switch off.
 */
const startFor = (env: NodeJS.ProcessEnv) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    yield* fs.makeDirectory(config.stateDir, { recursive: true });
    yield* fs.writeFileString(
      path.join(config.stateDir, "host-control.json"),
      '{"keepAwakeEnabled":false,"stayAwakeUntil":null}',
    );
    const calls = yield* Ref.make<ReadonlyArray<string>>([]);
    const note = (call: string) => Ref.update(calls, (list) => [...list, call]);
    const services = Layer.mergeAll(
      Layer.succeed(AgentControl.AgentControl, {
        activeThreadIds: note("list agents").pipe(Effect.as([thread])),
        pause: () => note("pause").pipe(Effect.as(RunId.make("run-1"))),
        resume: () => note("resume").pipe(Effect.as("resumed" as const)),
      }),
      Layer.succeed(GuardInputs.AgentGuardInputsReader, {
        read: note("read the computer").pipe(Effect.as(trouble)),
      }),
      Layer.mock(ProcessRunner.ProcessRunner)({}),
      ServerSettings.layerTest(),
    );
    const context = yield* Layer.build(
      HostControl.layer.pipe(Layer.provideMerge(AgentGuards.layer), Layer.provide(services)),
    ).pipe(Effect.provideService(HostProcess.Environment, env));
    yield* TestClock.adjust("20 minutes");
    const control = yield* HostControl.HostControl.pipe(Effect.provide(context));
    return {
      calls: yield* Ref.get(calls),
      hold: yield* control.holds.pipe(Stream.take(1), Stream.runCollect),
      wroteGuardLog: yield* fs.exists(path.join(config.stateDir, "agent-guards.json")),
    };
  }).pipe(Effect.scoped, Effect.provide(configLayer));

describe("lid-closed preview", () => {
  it.effect("is off by default: no guard checks, pauses or log, and keep-awake as before", () =>
    Effect.gen(function* () {
      const server = yield* startFor({});
      expect(server.calls).toEqual([]);
      expect(server.wroteGuardLog).toBe(false);
      // The saved master switch belongs to the preview, so it does not stop keep-awake here.
      expect([...server.hold]).toEqual([{ enabled: true, manual: false }]);
    }),
  );

  it.effect("starts the guards and honors the saved switch with VZN_LID_CLOSED_PREVIEW=1", () =>
    Effect.gen(function* () {
      const server = yield* startFor({ VZN_LID_CLOSED_PREVIEW: "1" });
      expect(server.calls).toContain("read the computer");
      expect(server.calls).toContain("pause");
      expect(server.wroteGuardLog).toBe(true);
      expect([...server.hold]).toEqual([{ enabled: false, manual: false }]);
    }),
  );
});
