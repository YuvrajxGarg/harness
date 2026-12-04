import type { ReactNode } from "react";

import { useLiveVerbLabel, type LiveVerb } from "../useTaskLive";
import { ActivityPixel } from "./PixelIcon";
import { VERB_ACTIVITY } from "./pixelToolActivity";

/** A crew status: a picture and the plain verb. The verb is too broad for a varied word. */
export function LiveVerbStatus({
  verb,
  seed,
  children,
}: {
  readonly verb: LiveVerb;
  readonly seed: string;
  /** Today's mark, shown when pixel animations are off. */
  readonly children: ReactNode;
}) {
  const verbLabel = useLiveVerbLabel();
  return (
    <>
      <ActivityPixel activity={VERB_ACTIVITY[verb]} seed={seed} moving>
        {children}
      </ActivityPixel>
      {verbLabel(verb)}
    </>
  );
}
