import { use, useEffect, useRef, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useVznPrefs } from "../vznPrefs";
import { pixelAnimationFor, type PixelActivityId } from "./pixelActivities";
import { pixelAnimation, type PixelAnimationId } from "./pixelAnimations";
import { PixelOverlayContext } from "./pixelOverlay";
import { startPixelAnimation } from "./pixelEngine";

function PixelCanvas({ animation }: { readonly animation: PixelAnimationId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- draws on the canvas from the shared clock until unmount
  useEffect(() => {
    const canvas = ref.current;
    return canvas ? startPixelAnimation(canvas, animation) : undefined;
  }, [animation]);
  return (
    <canvas
      ref={ref}
      data-pixel-animation={animation}
      data-pixel-hue={pixelAnimation(animation).hue}
      className="pixel-icon block shrink-0"
    />
  );
}

/** One pixel animation, as tall as the text around it. Decoration only: the words say what happens. */
export function PixelIcon({
  animation,
  className,
}: {
  readonly animation: PixelAnimationId;
  readonly className?: string;
}) {
  const overlay = use(PixelOverlayContext);
  return (
    <span
      aria-hidden
      className={cn("inline-flex size-[1em] shrink-0 items-center justify-center", className)}
    >
      {overlay ? null : <PixelCanvas animation={animation} />}
    </span>
  );
}

export function usePixelAnimations(): boolean {
  return useVznPrefs().pixelAnimations;
}

/**
 * The pixel icon of an activity, or `children` (today's icon) when pixel animations are off.
 * `seed` keeps the same picture for one run.
 */
export function ActivityPixel({
  activity,
  seed,
  className,
  label,
  children = null,
}: {
  readonly activity: PixelActivityId;
  readonly seed: string;
  readonly className?: string;
  /** Said once to screen readers, where the replaced icon said it. */
  readonly label?: string;
  readonly children?: ReactNode;
}) {
  if (!usePixelAnimations()) return children;
  const icon = (
    <PixelIcon
      animation={pixelAnimationFor(activity, seed)}
      {...(className ? { className } : {})}
    />
  );
  if (label === undefined) return icon;
  return (
    <span role="status" aria-label={label} className="flex">
      {icon}
    </span>
  );
}
