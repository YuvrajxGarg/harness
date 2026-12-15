// @effect-diagnostics nodeBuiltinImport:off -- Writes real files in the folder the overlay reads.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import { readComputerControlActivities } from "./ComputerControlOverlay.ts";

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
