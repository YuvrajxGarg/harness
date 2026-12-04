import { type RefObject, useEffect, useRef, useState } from "react";

const SETTLE_MS = 1_000;
const LOOK_MS = 100;

/** Where the element sits in what it scrolls with, so scrolling alone does not count as a move. */
function placeOf(element: HTMLElement): number {
  let place = element.getBoundingClientRect().top;
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    place += node.scrollTop;
  }
  return Math.round(place);
}

/**
 * True once the element has been on screen and still for a moment. A button that just appeared or
 * just moved may be under a finger that was aiming at something else.
 *
 * `checkStill` looks again at the tap itself, in case it moved since the last look.
 */
export function useSettled(ref: RefObject<HTMLElement | null>) {
  const [settled, setSettled] = useState(false);
  const last = useRef<{ place: number; since: number } | null>(null);
  const look = () => {
    const element = ref.current;
    if (element === null) return false;
    const now = performance.now();
    const place = placeOf(element);
    if (last.current === null || last.current.place !== place) last.current = { place, since: now };
    const still = now - last.current.since >= SETTLE_MS;
    setSettled(still);
    return still;
  };
  const latestLook = useRef(look);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches layout, which React does not report
  useEffect(() => {
    latestLook.current();
    const timer = window.setInterval(() => latestLook.current(), LOOK_MS);
    const onVisibility = () => {
      last.current = null;
      latestLook.current();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return { settled, checkStill: look };
}
