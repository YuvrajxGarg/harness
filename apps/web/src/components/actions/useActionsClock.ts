import { useEffect, useEffectEvent, useState } from "react";

/** The time now, moving only while something on the page is counting. */
export function useActionsClock(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the wall clock while a run is counting
  useEffect(() => {
    if (intervalMs === null) return;
    const tick = () => setNow(Date.now());
    const start = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(start);
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the document's visibility
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/** Reads every `delayMs`, and not at all while it is null. Stops with the page. */
export function useActionsPoll(delayMs: number | null, read: () => void): void {
  const onTick = useEffectEvent(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that asks the server again while a run is live
  useEffect(() => {
    if (delayMs === null) return;
    const timer = setInterval(() => onTick(), delayMs);
    return () => clearInterval(timer);
  }, [delayMs]);
}

/** Reads when the reader comes back to the page, however long it was away. */
export function useActionsReturn(read: () => void): void {
  const onReturn = useEffectEvent(() => {
    if (document.visibilityState === "visible") read();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window focus and visibility listeners
  useEffect(() => {
    const listener = () => onReturn();
    window.addEventListener("focus", listener);
    document.addEventListener("visibilitychange", listener);
    return () => {
      window.removeEventListener("focus", listener);
      document.removeEventListener("visibilitychange", listener);
    };
  }, []);
}
