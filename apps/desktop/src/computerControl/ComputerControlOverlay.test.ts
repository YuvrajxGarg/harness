// @effect-diagnostics nodeBuiltinImport:off -- Writes real files in the folder the overlay reads.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import { readComputerControlActivities, shownApproval } from "./ComputerControlOverlay.ts";

describe("readComputerControlActivities", () => {
  it("reads live servers' notes and removes those whose process died", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-cc-"));
    try {
      NodeFS.writeFileSync(NodePath.join(dir, "active-11.json"), '{"at":5,"acting":true}');
      NodeFS.writeFileSync(NodePath.join(dir, "active-22.json"), '{"at":6,"acting":false}');
      NodeFS.writeFileSync(NodePath.join(dir, "stop"), "4");
      const activities = readComputerControlActivities(dir, (pid) => pid === 11);
      assert.deepEqual(activities, [{ at: 5, acting: true }]);
      assert.deepEqual(NodeFS.readdirSync(dir).toSorted(), ["active-11.json", "stop"]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is empty before any agent has used the computer", () => {
    assert.deepEqual(readComputerControlActivities("/nonexistent/vzn-cc"), []);
  });
});

describe("shownApproval", () => {
  const approval = (overrides: Record<string, unknown> = {}) => ({
    approval: {
      key: "env:thread:req:1",
      task: "Render the timeline",
      question: false,
      outcome: null,
      sending: false,
      request: { requestKind: "command", detail: "osascript -e 'tell app \"Premiere\"'" },
      ...overrides,
    },
  });

  it("shows the command an approval asks for", () => {
    assert.deepEqual(shownApproval(approval()), {
      key: "env:thread:req:1",
      task: "Render the timeline",
      detail: "osascript -e 'tell app \"Premiere\"'",
      sending: false,
    });
  });

  it("leaves questions, answered requests and unloaded requests to VZN", () => {
    assert.isNull(shownApproval(approval({ question: true })));
    assert.isNull(shownApproval(approval({ outcome: "answered" })));
    assert.isNull(shownApproval(approval({ request: null })));
    assert.isNull(shownApproval({ approval: null }));
    assert.isNull(shownApproval("nope"));
  });
});
