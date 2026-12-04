// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";
import { describe, expect, it } from "vite-plus/test";

import { stripTerminalSequences } from "./stripTerminalSequences.ts";

const ESC = "\u001b";
const CPU_LIMIT_US = 5_000_000;

describe("stripTerminalSequences", () => {
  it("keeps what Node keeps", () => {
    const parts = [
      ESC,
      "\u009b",
      "\u009c",
      "\u0007",
      "\\",
      "]",
      "[",
      "(",
      "#",
      ";",
      ":",
      "?",
      "8",
      "31",
      "12345",
      "m",
      "K",
      "o",
      "a b",
      "\n",
      "\r\n",
      "é",
      "😀",
      "~",
      `${ESC}]8;;https://x.example${ESC}\\`,
      `${ESC}[1;31m`,
    ];
    let seed = 7;
    const next = (limit: number) => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return Math.floor((seed / 2 ** 32) * limit);
    };
    for (let run = 0; run < 20_000; run++) {
      const text = Array.from({ length: next(24) }, () => parts[next(parts.length)]).join("");
      const expected = NodeUtil.stripVTControlCharacters(text);
      if (stripTerminalSequences(text) !== expected) {
        expect.fail(`differs from Node for ${JSON.stringify(text)}`);
      }
    }
  });

  // Processor time, so a busy machine does not matter. Quadratic time is far over the limit.
  it.each([
    ["unfinished commands", `${ESC}]`.repeat(100_000)],
    ["unfinished commands after a finished one", `${ESC}]x\u0007${`${ESC}]`.repeat(100_000)}`],
    ["unfinished controls", `${ESC}[`.repeat(100_000)],
    ["one long control", `${ESC}[${";".repeat(200_000)}`],
    ["one long list of numbers", `${ESC}[${"1;".repeat(100_000)}!`],
  ])("cleans %s in time that grows with the text", (_name, text) => {
    const start = process.threadCpuUsage();
    stripTerminalSequences(text);
    const used = process.threadCpuUsage(start);
    expect(used.user + used.system).toBeLessThan(CPU_LIMIT_US);
  });
});
