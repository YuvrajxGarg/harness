import { assert, describe, it } from "@effect/vitest";

import { controlOutline } from "./controlOutline.ts";
import type { ControlNode, ControlView } from "./macControls.ts";

const view = (nodes: ReadonlyArray<ControlNode>, more: Partial<ControlView> = {}): ControlView => ({
  view: "v1",
  app: "WhatsApp",
  front: false,
  window: "",
  otherWindows: [],
  cut: false,
  nodes,
  ...more,
});

const CHATS: ReadonlyArray<ControlNode> = [
  { parent: -1, role: "AXWindow", name: "WhatsApp" },
  { parent: 0, role: "AXGroup", actions: ["scroll_to"] },
  { parent: 1, role: "AXRow", actions: ["select"], selected: true },
  { parent: 2, role: "AXStaticText", value: "Team" },
  { parent: 2, role: "AXButton", name: "Mute", actions: ["press"] },
  { parent: 1, role: "AXRow", actions: ["select"] },
  { parent: 5, role: "AXStaticText", value: "Family" },
  { parent: 5, role: "AXButton", name: "Mute", actions: ["press"], disabled: true },
  { parent: 1, role: "AXTextField", subrole: "AXSecureTextField", name: "PIN", protected: true },
  { parent: 1, role: "AXCheckBox", name: "Read receipts", value: "1", actions: ["press"] },
];

describe("controlOutline", () => {
  it("names unnamed rows by their text and leaves out empty containers", () => {
    assert.deepEqual(controlOutline(view(CHATS)).split("\n"), [
      "View v1: WhatsApp (in the background).",
      '[0] window "WhatsApp"',
      '  [2] row "Team, Mute" selected (select)',
      '    [4] button "Mute"',
      '  [5] row "Family, Mute" (select)',
      '    [7] button "Mute" disabled',
      '  [8] password field "PIN"',
      '  [9] check box "Read receipts" on',
    ]);
  });

  it("shows what a named text says, and which button closes the window", () => {
    const calculator: ReadonlyArray<ControlNode> = [
      { parent: -1, role: "AXWindow", name: "Calculator" },
      { parent: 0, role: "AXStaticText", name: "Edit field", value: "56" },
      { parent: 0, role: "AXButton", subrole: "AXCloseButton", actions: ["press"] },
    ];
    assert.deepEqual(controlOutline(view(calculator)).split("\n").slice(2), [
      '  [1] text "Edit field" = "56"',
      "  [2] close window button",
    ]);
  });

  it("keeps the numbers and says where each match sits when given a query", () => {
    const lines = controlOutline(view(CHATS), "family mute").split("\n");
    assert.deepEqual(lines.slice(1), [
      '[5] row "Family, Mute" (select) in "WhatsApp"',
      '[7] button "Mute" disabled in "WhatsApp > Family, Mute"',
    ]);
  });

  it("says when controls are left out or there are none", () => {
    const many = Array.from({ length: 300 }, (_, index) => ({
      parent: -1,
      role: "AXButton",
      name: `Item ${index}`,
      actions: ["press"],
    }));
    assert.include(controlOutline(view(many)), "80 more not shown");
    assert.include(controlOutline(view([{ parent: -1, role: "AXWindow" }])), "no controls here");
    assert.include(controlOutline(view(CHATS), "export"), 'Nothing here matches "export"');
  });
});
