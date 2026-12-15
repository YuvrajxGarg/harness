import type { ThreadPendingApproval } from "@t3tools/client-runtime/state/thread-requests";
import type { AgentPauseReason, DesktopTrayThread, HostControlStatus } from "@t3tools/contracts";

import type { VznAgent } from "../agents";
import type { RequestOutcome } from "../phone/useShownRequest";

/**
 * What the main window sends the menu bar popover to draw. It crosses to another window, so it
 * holds plain values only.
 */
export type MenuBarFace = Pick<
  VznAgent,
  "name" | "hex" | "faceId" | "shapeId" | "accessoryId" | "portraitSpec" | "faceShape"
>;

export interface MenuBarApproval {
  /** Names this request in this wording; an answer carries it back. */
  readonly key: string;
  readonly thread: DesktopTrayThread;
  readonly agent: MenuBarFace | null;
  readonly agentName: string | null;
  readonly task: string;
  readonly project: string | null;
  readonly folder: string | null;
  /** Null for a question, or a request that has not loaded: those open in VZN. */
  readonly request: ThreadPendingApproval | null;
  readonly question: boolean;
  /** Set once the shown request can no longer be answered. */
  readonly outcome: RequestOutcome | null;
  readonly hasNext: boolean;
  readonly confirming: boolean;
  readonly sending: boolean;
  readonly error: string | null;
}

export interface MenuBarRow {
  readonly thread: DesktopTrayThread;
  readonly agent: MenuBarFace | null;
  readonly name: string | null;
  readonly task: string;
  readonly state: "needs-you" | "working" | "paused";
  readonly pauseReason: AgentPauseReason | null;
}

export interface MenuBarState {
  readonly locale: string;
  readonly connected: boolean;
  readonly mayOperate: boolean;
  /** False while a button's request is on its way, or when none can be sent. */
  readonly canAct: boolean;
  readonly host:
    | (Omit<HostControlStatus, "stayAwakeUntil"> & { readonly stayAwakeUntil: number | null })
    | null;
  readonly lead: MenuBarFace | null;
  readonly needsYou: number;
  readonly working: number;
  readonly approval: MenuBarApproval | null;
  readonly rows: ReadonlyArray<MenuBarRow>;
  /** True when the one button for everyone should resume rather than pause. */
  readonly resumeAll: boolean;
  readonly error: string | null;
}
