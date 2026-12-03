import type { ActionsQuota, ActionsRunError } from "@t3tools/contracts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Below this many calls left in the hour, every read slows to a minute so agents keep theirs. */
const LOW_QUOTA = 1_000;
const SLOW_MS = MINUTE;
const RECENT_RUN_MS = 7 * 24 * 60 * MINUTE;

const BUSY_MS = 14 * SECOND;
const IDLE_MS = 59 * SECOND;
const QUIET_MS = 5 * MINUTE;
const JOBS_MS = 9 * SECOND;
const FORCED_MS = 3 * SECOND;
const FAILED_MS = 30 * SECOND;

const isLowQuota = (quota: ActionsQuota | null, now: number) =>
  quota !== null && quota.remaining < LOW_QUOTA && quota.resetAt > now;

interface ReadState {
  readonly readAt: number | null;
  readonly failedAt: number | null;
  readonly error: ActionsRunError | null;
}

/** When a failed read may be tried again. GitHub's own time wins, even over a pressed Refresh. */
const retryAt = ({ error, failedAt }: ReadState, forced: boolean) =>
  error === null || failedAt === null
    ? 0
    : error.reason === "rate-limited"
      ? (error.retryAt ?? failedAt + MINUTE)
      : failedAt + (forced ? FORCED_MS : FAILED_MS);

export function runsReadDue(
  state: ReadState & { readonly running: boolean; readonly lastRunAt: number | null },
  input: { readonly now: number; readonly forced: boolean; readonly quota: ActionsQuota | null },
): boolean {
  if (input.now < retryAt(state, input.forced)) return false;
  if (state.readAt === null) return true;
  const age = input.now - state.readAt;
  if (input.forced) return age >= FORCED_MS;
  const pace = state.running
    ? BUSY_MS
    : state.lastRunAt !== null && input.now - state.lastRunAt < RECENT_RUN_MS
      ? IDLE_MS
      : QUIET_MS;
  return age >= (isLowQuota(input.quota, input.now) ? Math.max(pace, SLOW_MS) : pace);
}

export function jobsReadDue(
  state: ReadState & { readonly final: boolean },
  input: { readonly now: number; readonly quota: ActionsQuota | null },
): boolean {
  if (state.final || input.now < retryAt(state, false)) return false;
  if (state.readAt === null) return true;
  return input.now - state.readAt >= (isLowQuota(input.quota, input.now) ? SLOW_MS : JOBS_MS);
}
