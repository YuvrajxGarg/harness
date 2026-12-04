import { useLocale } from "gt-react";
import { useEffect, useState } from "react";

import { pixelWord, WORD_HOLD_MS, type PixelActivityId } from "./pixelActivities";
import { onPixelTick } from "./pixelEngine";
import { usePixelAnimations } from "./PixelIcon";

/**
 * A label for an activity, or null when today's word should stay: the setting is off, or the app is
 * not in English, which is the only language the pool is written in.
 */
export function usePixelWord(
  activity: PixelActivityId | null,
  seed: string,
  startedAt: string | null,
): string | null {
  const english = useLocale().startsWith("en");
  const enabled = usePixelAnimations() && english && activity !== null;
  const [mountedAt] = useState(() => Date.now());
  const started = startedAt === null ? Number.NaN : Date.parse(startedAt);
  const since = Number.isFinite(started) ? started : mountedAt;
  const [step, setStep] = useState(() => Math.floor(Math.max(0, mountedAt - since) / WORD_HOLD_MS));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the shared animation clock
  useEffect(() => {
    if (!enabled) return;
    // On the icons' clock, so the word holds still whenever they do.
    return onPixelTick(() => {
      const next = Math.floor(Math.max(0, Date.now() - since) / WORD_HOLD_MS);
      setStep((shown) => (shown === next ? shown : next));
    });
  }, [enabled, since]);
  return enabled ? pixelWord(activity, seed, step * WORD_HOLD_MS) : null;
}
