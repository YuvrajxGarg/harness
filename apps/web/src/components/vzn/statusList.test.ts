import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ThreadId } from "@t3tools/contracts";
import { leadReplyText, readLeadReply } from "@t3tools/shared/leadReader";
import { describe, expect, it } from "vite-plus/test";

import {
  entriesFromStatus,
  entriesFromUpdates,
  statusRows,
  statusSummary,
  type StatusEntry,
} from "./statusList";

const shell = (id: string, title: string, status: string, settled = false) =>
  [
    id,
    {
      id: ThreadId.make(id),
      title,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingSubagentRequest: null,
      pendingGuestMessageCount: 0,
      interactionMode: "default",
      hasActionableProposedPlan: false,
      runtime: { status, lastError: null },
      settledOverride: settled ? "settled" : null,
      pullRequests: [],
      pendingBackgroundTasks: [],
    } as unknown as EnvironmentThreadShell,
  ] as const;

describe("status list", () => {
  it("files Space updates under the four sections", () => {
    const entries = entriesFromUpdates([
      { threadId: ThreadId.make("a"), title: "A", state: "done" },
      { threadId: ThreadId.make("b"), title: "B", state: "needs_you", detail: "Asked" },
      { threadId: ThreadId.make("c"), title: "C", state: "failed" },
      { threadId: ThreadId.make("d"), title: "D", state: "working" },
    ]);
    const rows = statusRows(entries, new Map());
    expect(rows.map((row) => [row.threadId, row.section])).toEqual([
      ["d", "working"],
      ["b", "waiting"],
      ["c", "waiting"],
      ["a", "parked"],
    ]);
    expect(rows[1]?.note).toBe("Asked");
  });

  it("keeps a row in its section and strikes it through once the thread finishes", () => {
    const entries: ReadonlyArray<StatusEntry> = [
      { threadId: "a", title: "Old title", section: "working" },
    ];
    const running = statusRows(entries, new Map([shell("a", "Ship it", "running")]));
    expect(running[0]).toMatchObject({
      title: "Ship it",
      section: "working",
      lane: "working",
      finished: false,
      linked: true,
    });
    const finished = statusRows(entries, new Map([shell("a", "Ship it", "completed", true)]));
    expect(finished[0]).toMatchObject({ section: "working", finished: true });
  });

  it("follows the live lane when the lead gave no section", () => {
    const rows = statusRows(
      [{ threadId: "a" }, { threadId: "b" }, { threadId: "missing" }],
      new Map([shell("a", "A", "running"), shell("b", "B", "completed", true)]),
    );
    expect(rows.map((row) => [row.threadId, row.section, row.title, row.linked])).toEqual([
      ["a", "working", "A", true],
      // Unknown here (another project, or made up): no title and no link.
      ["missing", "parked", null, false],
      ["b", "done", "B", true],
    ]);
  });

  it("sums up what needs the user first, then what is moving", () => {
    const row = (section: "working" | "waiting" | "parked", finished = false) => ({
      threadId: section,
      title: section,
      note: null,
      section,
      lane: null,
      finished,
      linked: true,
    });
    expect(statusSummary([row("working"), row("waiting")])).toEqual({
      kind: "needs-you",
      count: 1,
    });
    expect(statusSummary([row("working"), row("waiting", true)])).toEqual({
      kind: "moving",
      count: 1,
    });
    expect(statusSummary([row("parked")])).toEqual({ kind: "quiet" });
  });

  it("reads a vzn-status block out of a reply", () => {
    const reply = [
      "Here is where things stand.",
      "",
      "```vzn-status",
      '{"summary":"One thing is moving.","threads":[{"threadId":"t1","note":"building","state":"working"},{"threadId":"t2"}]}',
      "```",
    ].join("\n");
    const read = readLeadReply(reply);
    const status = read.parts.find((part) => part.kind === "status")?.status;
    expect(leadReplyText(read)).toBe("Here is where things stand.");
    expect(status?.summary).toBe("One thing is moving.");
    expect(status && entriesFromStatus(status)).toEqual([
      { threadId: "t1", note: "building", section: "working" },
      { threadId: "t2", note: undefined, section: undefined },
    ]);
  });

  it("shows a malformed or marked-up block as plain words", () => {
    for (const body of ["not json", '{"threads":[]}', '{"threads":[{"threadId":"<b>x</b>"}]}']) {
      const { parts } = readLeadReply(`Hi\n\n\`\`\`vzn-status\n${body}\n\`\`\``);
      expect(parts.map((part) => part.kind)).toEqual(["text", "fallback"]);
    }
  });
});
