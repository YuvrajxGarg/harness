import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { SpaceThreadUpdate } from "@t3tools/contracts";
import type { LeadStatus } from "@t3tools/shared/leadReader";

import { threadLane, type ThreadLane } from "./lanes";

/**
 * The live status list a Space's main chat shows: from a Space update, or from a `vzn-status`
 * block the lead writes instead of prose. Each row keeps the section it was reported in and
 * strikes through once its thread finishes, so the card updates without a new message.
 */

export type StatusSection = "working" | "waiting" | "parked" | "done";
export const STATUS_SECTIONS: ReadonlyArray<StatusSection> = [
  "working",
  "waiting",
  "parked",
  "done",
];

export interface StatusEntry {
  readonly threadId: string;
  /** Shown until the live thread is known, such as a title from a Space update. */
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  /** The section it was reported in; without one it follows the thread's live lane. */
  readonly section?: StatusSection | undefined;
}

export interface StatusRow {
  readonly threadId: string;
  /** Null when neither the thread nor its report names it, such as for a wrong thread ID. */
  readonly title: string | null;
  readonly note: string | null;
  readonly section: StatusSection;
  /** Where the thread stands now, or null when it is not known here. */
  readonly lane: ThreadLane | null;
  /** The thread finished since, so the row strikes through. */
  readonly finished: boolean;
  /** The thread is known in this project, so the row can open it. */
  readonly linked: boolean;
}

function sectionOfUpdate(state: SpaceThreadUpdate["state"]): StatusSection {
  switch (state) {
    case "working":
      return "working";
    case "needs_you":
    case "failed":
      return "waiting";
    case "done":
      return "parked";
  }
}

function sectionOfLane(lane: ThreadLane): StatusSection {
  switch (lane) {
    case "working":
      return "working";
    case "waiting":
      return "waiting";
    case "review":
      return "parked";
    case "finished":
      return "done";
  }
}

export const entriesFromUpdates = (
  updates: ReadonlyArray<SpaceThreadUpdate>,
): ReadonlyArray<StatusEntry> =>
  updates.map((update) => ({
    threadId: update.threadId,
    title: update.title,
    note: update.detail,
    section: sectionOfUpdate(update.state),
  }));

type LiveShell = Parameters<typeof threadLane>[0] & Pick<EnvironmentThreadShell, "id" | "title">;

/** Rows in section order, each with its live title and whether it has finished. */
export function statusRows(
  entries: ReadonlyArray<StatusEntry>,
  shells: ReadonlyMap<string, LiveShell>,
): ReadonlyArray<StatusRow> {
  const seen = new Set<string>();
  const rows: StatusRow[] = [];
  for (const entry of entries) {
    if (seen.has(entry.threadId)) continue;
    seen.add(entry.threadId);
    const shell = shells.get(entry.threadId);
    const lane = shell === undefined ? null : threadLane(shell);
    rows.push({
      threadId: entry.threadId,
      title: shell?.title.trim() || entry.title?.trim() || null,
      note: entry.note?.trim() || null,
      section: entry.section ?? (lane === null ? "parked" : sectionOfLane(lane)),
      lane,
      finished: lane === "finished",
      linked: shell !== undefined,
    });
  }
  return STATUS_SECTIONS.flatMap((section) => rows.filter((row) => row.section === section));
}

export type StatusSummary =
  | { readonly kind: "needs-you"; readonly count: number }
  | { readonly kind: "moving"; readonly count: number }
  | { readonly kind: "quiet" };

/** What the one line under the header says, from the rows that have not finished. */
export function statusSummary(rows: ReadonlyArray<StatusRow>): StatusSummary {
  const open = rows.filter((row) => !row.finished);
  const waiting = open.filter((row) => row.section === "waiting").length;
  if (waiting > 0) return { kind: "needs-you", count: waiting };
  const working = open.filter((row) => row.section === "working").length;
  if (working > 0) return { kind: "moving", count: working };
  return { kind: "quiet" };
}

/** The rows of a `vzn-status` block; the shared reader already checked them. */
export const entriesFromStatus = (status: LeadStatus): ReadonlyArray<StatusEntry> =>
  status.threads.map((thread) => ({
    threadId: thread.threadId,
    note: thread.note,
    section: thread.state,
  }));
