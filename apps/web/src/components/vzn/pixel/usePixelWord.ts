import { useLocale } from "gt-react";
import { useEffect, useState } from "react";

import { pixelWord, WORD_HOLD_MS, type PixelActivityId } from "./pixelActivities";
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
  const [now, setNow] = useState(mountedAt);
  const started = startedAt === null ? Number.NaN : Date.parse(startedAt);
  const since = Number.isFinite(started) ? started : mountedAt;
  const elapsed = Math.max(0, now - since);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wakes once when the label on screen has had its time
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      const left = WORD_HOLD_MS - (Math.max(0, Date.now() - since) % WORD_HOLD_MS);
      timer = setTimeout(() => {
        setNow(Date.now());
        wake();
      }, left + 20);
    };
    wake();
    return () => clearTimeout(timer);
  }, [enabled, since]);
  return enabled ? pixelWord(activity, seed, elapsed) : null;
}
