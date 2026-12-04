import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { prefersReducedMotion } from "~/lib/reducedMotion";

import {
  GRID,
  pixelAnimation,
  type PixelAnimation,
  type PixelAnimationId,
  type PixelHue,
} from "./pixelAnimations";

/** One step of the shared clock. Every animation holds each frame for a whole number of steps. */
const PIXEL_TICK_MS = 125;

/** With more icons than this on the clock, they all move at half speed. */
const FULL_SPEED_ICONS = 8;

const FAINT = [0, 0.3, 0.62, 1, 1] as const;

interface Painter {
  readonly canvas: HTMLCanvasElement;
  readonly animation: PixelAnimation;
  frame: number;
}

const painters = new Set<Painter>();
const running = new Set<Painter>();
let ticks = 0;
let step = 0;
const listeners = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | null = null;
let stopWatchingLook: (() => void) | null = null;

interface Inks {
  readonly base: string;
  readonly high: string;
}

const inks = new Map<PixelHue, Inks>();

// Both colors come from one style read per hue, so mounting many icons does not read many styles.
function inksFor(painter: Painter): Inks {
  const { hue } = painter.animation;
  const known = inks.get(hue);
  if (known) return known;
  const style = getComputedStyle(painter.canvas);
  const next = { base: style.color, high: style.borderTopColor };
  if (painter.canvas.isConnected) inks.set(hue, next);
  return next;
}

function paint(painter: Painter) {
  const { canvas, animation, frame } = painter;
  // Drawn on the CPU: a GPU layer for each tiny icon costs more than its few squares.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cells = animation.frames[frame];
  if (!context || !cells) return;
  const size = canvas.width / GRID;
  const { base, high } = inksFor(painter);
  context.clearRect(0, 0, canvas.width, canvas.height);
  for (let shade = 1; shade <= 4; shade += 1) {
    context.globalAlpha = FAINT[shade]!;
    context.fillStyle = shade === 4 ? high : base;
    for (let cell = 0; cell < cells.length; cell += 1) {
      if (cells[cell] !== shade) continue;
      context.fillRect((cell % GRID) * size, Math.floor(cell / GRID) * size, size, size);
    }
  }
}

/** Whole device pixels per cell, so edges stay sharp; about as tall as the text beside it. */
function resize(painter: Painter) {
  const { canvas } = painter;
  const ratio = window.devicePixelRatio || 1;
  const font = Number.parseFloat(getComputedStyle(canvas).fontSize) || 14;
  const cell = Math.max(Math.round((font * ratio) / GRID), Math.ceil(1.4 * ratio));
  const pixels = cell * GRID;
  if (canvas.width !== pixels) {
    canvas.width = pixels;
    canvas.height = pixels;
    canvas.style.width = `${pixels / ratio}px`;
    canvas.style.height = `${pixels / ratio}px`;
  }
  paint(painter);
}

function tick() {
  ticks += 1;
  if (running.size > FULL_SPEED_ICONS && ticks % 2 === 1) return;
  // Counted, not read from the time, so half speed plays every frame instead of dropping some.
  step += 1;
  for (const listener of listeners) listener();
  for (const painter of running) {
    const { every, frames } = painter.animation;
    const frame = Math.floor(step / every) % frames.length;
    if (frame === painter.frame) continue;
    painter.frame = frame;
    paint(painter);
  }
}

function setRunning(painter: Painter, next: boolean) {
  if (next) running.add(painter);
  else running.delete(painter);
  // A row that scrolled away keeps its frame; less motion shows the still one.
  if (!next && prefersReducedMotion() && painter.frame !== painter.animation.still) {
    painter.frame = painter.animation.still;
    paint(painter);
  }
  if (running.size > 0) clock ??= setInterval(tick, PIXEL_TICK_MS);
  else if (clock !== null) {
    clearInterval(clock);
    clock = null;
  }
}

function watchLook(): () => void {
  let pending = 0;
  const repaint = () => {
    cancelAnimationFrame(pending);
    // After the theme's own style changes have landed.
    pending = requestAnimationFrame(() => {
      inks.clear();
      for (const painter of painters) resize(painter);
    });
  };
  const observer = new MutationObserver(repaint);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme-id"],
  });
  window.addEventListener("resize", repaint);
  return () => {
    cancelAnimationFrame(pending);
    observer.disconnect();
    window.removeEventListener("resize", repaint);
    inks.clear();
  };
}

/** Runs on the shared clock, so it never runs when no icon is moving. */
export function onPixelTick(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Draws an animation on a canvas until the returned function is called. It moves only while
 * `moving` and on screen; otherwise it holds its still frame and costs no clock.
 */
export function startPixelAnimation(
  canvas: HTMLCanvasElement,
  id: PixelAnimationId,
  moving: boolean,
): () => void {
  const animation = pixelAnimation(id);
  const painter: Painter = { canvas, animation, frame: animation.still };
  stopWatchingLook ??= watchLook();
  painters.add(painter);
  resize(painter);
  const stopObserving = moving
    ? observeVisibleAnimation(canvas, (next) => setRunning(painter, next))
    : undefined;
  return () => {
    stopObserving?.();
    painters.delete(painter);
    setRunning(painter, false);
    if (painters.size === 0) {
      stopWatchingLook?.();
      stopWatchingLook = null;
    }
  };
}

/** For tests and measurements: how many icons are on the clock, and whether it ticks. */
export function pixelEngineState() {
  return { running: running.size, ticking: clock !== null };
}
