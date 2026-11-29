import { describe, expect, it } from "vite-plus/test";

import { buildHeroLinesPrompt, parseHeroLinesReply } from "./heroLines.ts";

describe("parseHeroLinesReply", () => {
  it("strips list markers and quotes, and drops long, empty and repeated lines", () => {
    const reply = [
      "1. Morning, Yuvraj. Ship something small?",
      '- "Homelander has coffee. You bring chaos."',
      "",
      "This line is far too long to ever fit above a composer box nicely at all",
      "morning, yuvraj. ship something small?",
      "Back in VZN. Where were we?",
    ].join("\n");
    expect(parseHeroLinesReply(reply, ["Back in VZN. Where were we?"])).toEqual([
      "Morning, Yuvraj. Ship something small?",
      "Homelander has coffee. You bring chaos.",
    ]);
  });
});

describe("buildHeroLinesPrompt", () => {
  it("leaves out the name when there is none and lists lines to avoid", () => {
    const prompt = buildHeroLinesPrompt({
      crew: [],
      recent: ["Fix Safari export"],
      when: "Sunday evening",
      avoid: ["Your move."],
    });
    expect(prompt).toContain("Their name is unknown");
    expect(prompt).toContain("Fix Safari export");
    expect(prompt).toContain("- Your move.");
  });
});
