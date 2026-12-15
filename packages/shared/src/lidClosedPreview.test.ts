import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as HostProcess from "./HostProcess.ts";
import { lidClosedPreview } from "./lidClosedPreview.ts";

const readWith = (env: NodeJS.ProcessEnv) =>
  lidClosedPreview.pipe(Effect.provideService(HostProcess.Environment, env));

describe("lidClosedPreview", () => {
  it.effect("is off unless the variable is exactly 1", () =>
    Effect.gen(function* () {
      for (const value of [undefined, "", "0", "true"]) {
        expect(yield* readWith({ VZN_LID_CLOSED_PREVIEW: value })).toBe(false);
      }
      expect(yield* readWith({ VZN_LID_CLOSED_PREVIEW: "1" })).toBe(true);
    }),
  );
});
