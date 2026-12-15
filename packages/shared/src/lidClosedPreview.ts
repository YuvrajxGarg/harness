import * as Effect from "effect/Effect";

import * as HostProcess from "./HostProcess.ts";

/**
 * The hidden switch for the unfinished lid-closed work: guards, pause and resume, the Mac menu bar
 * popover and the phone's computer controls. Off unless `VZN_LID_CLOSED_PREVIEW=1`. The server and
 * the desktop shell read it here; web and phone follow the server's `lidClosedPreview` capability.
 * Delete it when the whole feature ships.
 */
export const lidClosedPreview = Effect.map(
  HostProcess.Environment,
  (env) => env.VZN_LID_CLOSED_PREVIEW === "1",
);
