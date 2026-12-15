// @effect-diagnostics nodeBuiltinImport:off - The computer-use server is a plain Node process outside Effect.
// @effect-diagnostics globalDate:off - Activity times are compared with the desktop app's clock.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  COMPUTER_CONTROL_ACTIVE_PREFIX,
  COMPUTER_CONTROL_APPROVAL_FILE,
  COMPUTER_CONTROL_DIR_ENV,
  COMPUTER_CONTROL_DIR_NAME,
  COMPUTER_CONTROL_STOP_FILE,
  COMPUTER_CONTROL_TAKEOVER_FILE,
  parseComputerControlStop,
} from "@t3tools/shared/computerControl";

import type { ControlChannel } from "./computerTools.ts";

export function computerControlDir(env: NodeJS.ProcessEnv = process.env) {
  return env[COMPUTER_CONTROL_DIR_ENV] || NodePath.join(NodeOS.tmpdir(), COMPUTER_CONTROL_DIR_NAME);
}

function readTime(dir: string, file: string) {
  try {
    return parseComputerControlStop(NodeFS.readFileSync(NodePath.join(dir, file), "utf8"));
  } catch {
    return 0;
  }
}

export function readComputerControlStop(dir: string) {
  return readTime(dir, COMPUTER_CONTROL_STOP_FILE);
}

/** Tells the desktop app this process is acting, and removes the note when the process ends. */
export function makeControlFiles(dir: string = computerControlDir()): ControlChannel {
  const active = NodePath.join(dir, `${COMPUTER_CONTROL_ACTIVE_PREFIX}${process.pid}.json`);
  const remove = () => NodeFS.rmSync(active, { force: true });
  process.once("exit", remove);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      remove();
      process.exit(0);
    });
  }
  return {
    stopAt: () => readComputerControlStop(dir),
    takeoverAt: () => readTime(dir, COMPUTER_CONTROL_TAKEOVER_FILE),
    approvalPending: () => NodeFS.existsSync(NodePath.join(dir, COMPUTER_CONTROL_APPROVAL_FILE)),
    activity: (acting) => {
      try {
        // Only this user may write the files that stop or take over the agent.
        NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
        NodeFS.writeFileSync(active, JSON.stringify({ at: Date.now(), acting }));
      } catch {
        // The glow is a courtesy; acting must not fail because the temp folder is unwritable.
      }
    },
  };
}
