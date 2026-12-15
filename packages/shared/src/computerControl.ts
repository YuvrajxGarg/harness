/**
 * The computer-use server writes `active-<pid>.json` in this temp folder while it acts; the desktop
 * app shows the glow from it and writes `stop` (a millisecond time) for Stop. Whichever VZN server
 * runs the agent, the screen it drives is this one, so the folder is per user, not per server.
 */
export const COMPUTER_CONTROL_DIR_NAME = "vzn-computer-control";
export const COMPUTER_CONTROL_DIR_ENV = "VZN_COMPUTER_CONTROL_DIR";
export const COMPUTER_CONTROL_STOP_FILE = "stop";
export const COMPUTER_CONTROL_ACTIVE_PREFIX = "active-";
/**
 * The desktop app writes the time (milliseconds) here when the user presses Esc while an agent
 * drives the computer. Only that counts as taking over: the mouse moving does not.
 */
export const COMPUTER_CONTROL_TAKEOVER_FILE = "takeover";
/**
 * Present while the desktop app shows an approval card. The computer tools refuse to click or
 * type then, so an agent cannot press Allow on its own request.
 */
export const COMPUTER_CONTROL_APPROVAL_FILE = "approval-pending";

/** The glow stays while Claude thinks between steps, and fades this long after the last one. */
const COMPUTER_CONTROL_LINGER_MS = 15_000;
/** A step that claims to run longer than this belongs to a process that died mid-step. */
const COMPUTER_CONTROL_STEP_LIMIT_MS = 120_000;

export interface ComputerControlActivity {
  /** When the agent last started or finished a step, in milliseconds. */
  readonly at: number;
  /** True while a step is running. */
  readonly acting: boolean;
}

export function parseComputerControlActivity(text: string): ComputerControlActivity | undefined {
  try {
    const value = JSON.parse(text) as Partial<ComputerControlActivity>;
    return typeof value.at === "number" && typeof value.acting === "boolean"
      ? { at: value.at, acting: value.acting }
      : undefined;
  } catch {
    return undefined;
  }
}

/** True while any agent is acting, or acted recently enough that it is likely between steps. */
export function computerControlShowing(
  activities: ReadonlyArray<ComputerControlActivity>,
  now: number,
): boolean {
  return activities.some(
    (activity) =>
      now - activity.at <
      (activity.acting ? COMPUTER_CONTROL_STEP_LIMIT_MS : COMPUTER_CONTROL_LINGER_MS),
  );
}

export function parseComputerControlStop(text: string): number {
  const at = Number(text.trim());
  return Number.isFinite(at) ? at : 0;
}

/** Words the computer-use server puts in a result so VZN's hooks can react to it. */
export const COMPUTER_CONTROL_PAUSED_MARKER = "[vzn-computer:paused]";
export const COMPUTER_CONTROL_STOPPED_MARKER = "[vzn-computer:stopped]";
