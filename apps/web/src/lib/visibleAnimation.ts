import { onReducedMotionChange, prefersReducedMotion } from "./reducedMotion";

interface ObservedAnimation {
  element: HTMLElement | SVGElement;
  intersecting: boolean;
  onChange: ((running: boolean) => void) | undefined;
}

const animations = new Map<Element, ObservedAnimation>();
let observer: IntersectionObserver | null = null;
let stopWatchingMotion: (() => void) | null = null;

function updateAnimation(animation: ObservedAnimation) {
  const running =
    animation.intersecting && document.visibilityState === "visible" && !prefersReducedMotion();
  animation.element.style.setProperty("--visible-animation-state", running ? "running" : "paused");
  animation.element.style.setProperty(
    "--visible-animation-will-change",
    running ? "transform" : "auto",
  );
  animation.onChange?.(running);
}

function updateAnimations() {
  for (const animation of animations.values()) updateAnimation(animation);
}

/** `onChange` is for motion CSS cannot pause, such as a canvas drawn from a timer. */
export function observeVisibleAnimation(
  element: HTMLElement | SVGElement | null,
  onChange?: (running: boolean) => void,
) {
  if (element === null) return;
  element.style.setProperty("--visible-animation-state", "paused");
  element.style.setProperty("--visible-animation-will-change", "auto");
  if (typeof IntersectionObserver === "undefined") return;

  if (observer === null) {
    stopWatchingMotion = onReducedMotionChange(updateAnimations);
    document.addEventListener("visibilitychange", updateAnimations);
    observer = new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const entry of entries) {
        const animation = animations.get(entry.target);
        if (!animation) continue;
        animation.intersecting = entry.isIntersecting;
        updateAnimation(animation);
      }
    });
  }

  const animation = { element, intersecting: false, onChange };
  animations.set(element, animation);
  observer.observe(element);

  return () => {
    if (animations.get(element) !== animation) return;
    animations.delete(element);
    observer?.unobserve(element);
    element.style.setProperty("--visible-animation-state", "paused");
    element.style.setProperty("--visible-animation-will-change", "auto");
    if (animations.size === 0) {
      observer?.disconnect();
      observer = null;
      stopWatchingMotion?.();
      stopWatchingMotion = null;
      document.removeEventListener("visibilitychange", updateAnimations);
    }
  };
}
