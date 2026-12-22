// @effect-diagnostics nodeBuiltinImport:off - The computer-use server is a plain Node process outside Effect.
// @effect-diagnostics globalTimers:off - Limits how long a native helper may take to answer.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import type { Rect } from "./computerTools.ts";

/** Set for the computer-use server when this build has the helper, which only Mac builds do. */
export const MAC_CONTROLS_ENV = "VZN_MAC_CONTROLS";

/** One control as the helper found it; `parent` is an index into the same list, or -1. */
export interface ControlNode {
  readonly parent: number;
  readonly role: string;
  readonly subrole?: string;
  readonly name?: string;
  readonly value?: string;
  readonly disabled?: boolean;
  readonly focused?: boolean;
  readonly selected?: boolean;
  readonly protected?: boolean;
  readonly actions?: ReadonlyArray<string>;
}

export interface ControlView {
  readonly view: string;
  readonly app: string;
  readonly front: boolean;
  readonly window: string;
  readonly otherWindows: ReadonlyArray<string>;
  /** True when the app has more than the helper read. */
  readonly cut: boolean;
  readonly nodes: ReadonlyArray<ControlNode>;
}

export interface ScreenState {
  /** Front to back, in screen points. */
  readonly windows: ReadonlyArray<Rect & { readonly id: number; readonly pid: number }>;
  readonly frontPid: number;
  /** When the user last clicked, scrolled or typed, in milliseconds. */
  readonly lastInputAt: number;
}

/** Works an app's own controls. A refused action rejects with a sentence for the agent. */
export interface AppControls {
  readonly read: (target: {
    readonly app?: string | undefined;
    readonly window?: string | undefined;
    readonly part?: string | undefined;
  }) => Promise<ControlView>;
  readonly act: (step: {
    readonly view: string;
    readonly control: number;
    readonly action: string;
    readonly text?: string | undefined;
  }) => Promise<{ readonly confirmed: boolean }>;
  /** Ends every view of that view's app and reads the app again. */
  readonly finish: (view: string) => Promise<ControlView>;
  readonly screen: () => Promise<ScreenState>;
}

/** The helper beside a packaged app's resources, or in this checkout once built. */
export function findMacControls(
  entry: string,
  exists: (path: string) => boolean = NodeFS.existsSync,
) {
  let dir = NodePath.dirname(entry);
  while (dir !== NodePath.dirname(dir)) {
    for (const folder of ["mac-controls", "native/mac-controls/build"]) {
      const candidate = NodePath.join(dir, folder, "vzn-mac-controls");
      if (exists(candidate)) return candidate;
    }
    dir = NodePath.dirname(dir);
  }
  return undefined;
}

// The helper caps a read at 4 seconds and each app call at 2.
const ANSWER_MS = 30_000;

interface Reply {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

/** Starts the helper on first use, and again if it ended: its views are gone then. */
export function makeMacControls(command: string): AppControls {
  let child: NodeChildProcess.ChildProcessWithoutNullStreams | undefined;
  let nextId = 1;
  const waiting = new Map<number, (reply: Reply) => void>();

  const start = () => {
    if (child !== undefined) return child;
    const started = NodeChildProcess.spawn(command, [], { stdio: "pipe" });
    const ended = () => {
      if (child !== started) return;
      child = undefined;
      const message = "The Mac controls helper ended. Read the app again.";
      for (const settle of waiting.values()) settle({ error: { code: "ended", message } });
      waiting.clear();
    };
    started.once("error", ended);
    started.once("exit", ended);
    // A write that races the helper's exit fails here; `ended` answers the caller.
    started.stdin.on("error", () => undefined);
    started.stderr.resume();
    NodeReadline.createInterface({ input: started.stdout }).on("line", (line) => {
      const reply = JSON.parse(line) as Reply;
      if (reply.id === undefined) return;
      waiting.get(reply.id)?.(reply);
      waiting.delete(reply.id);
    });
    child = started;
    return started;
  };

  const ask = <T>(method: string, params: object = {}) =>
    new Promise<T>((resolve, reject) => {
      const helper = start();
      const id = nextId++;
      const timer = setTimeout(() => helper.kill(), ANSWER_MS);
      waiting.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result as T);
      });
      helper.stdin.write(`${JSON.stringify({ ...params, id, method })}\n`);
    });

  return {
    read: (target) => ask("read", target),
    act: (step) => ask("act", step),
    finish: (view) => ask("finish", { view }),
    screen: () => ask("screen"),
  };
}
