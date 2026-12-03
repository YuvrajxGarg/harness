import { useSyncExternalStore } from "react";

import type { PermissionModeId } from "./agents";
import type { SidebarLayout } from "./sidebarLayout";

export interface VznPrefs {
  /** Reduced quiets animation across the app, as the OS reduced-motion setting does. */
  readonly motion: "full" | "reduced";
  /** What a new agent starts with; each agent can still set its own. */
  readonly defaultModel: "opus" | "sonnet" | "haiku";
  readonly defaultPermission: PermissionModeId;
  /** Your usage, limits and streak under the composer of a new chat. */
  readonly newChatStats: boolean;
  /** The user's arrangement of the top of the sidebar; null until they change it. */
  readonly sidebarLayout: SidebarLayout | null;
  /** The sidebar's Spaces list, folded to its header. */
  readonly spacesCollapsed: boolean;
  /** What the new chat headline calls you; empty leaves names out. */
  readonly yourName: string;
  /** New chat headlines freshly written by a small Claude model instead of only the fixed lines. */
  readonly freshHeadlines: boolean;
  /** Pixel pictures and varied words while an agent works; off keeps the plain icons. */
  readonly pixelAnimations: boolean;
}

const KEY = "vzn:prefs";
const DEFAULTS: VznPrefs = {
  motion: "full",
  defaultModel: "sonnet",
  defaultPermission: "default",
  newChatStats: true,
  sidebarLayout: null,
  spacesCollapsed: false,
  yourName: "",
  freshHeadlines: true,
  pixelAnimations: true,
};

function read(): VznPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<VznPrefs>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let current: VznPrefs | null = null;
const listeners = new Set<() => void>();

export function getVznPrefs(): VznPrefs {
  current ??= read();
  return current;
}

export function setVznPrefs(patch: Partial<VznPrefs>) {
  current = { ...getVznPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private windows can refuse storage; the choice still holds for this session.
  }
  markMotion(current.motion);
  for (const listener of listeners) listener();
}

export function subscribeVznPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVznPrefs(): VznPrefs {
  return useSyncExternalStore(subscribeVznPrefs, getVznPrefs);
}

// CSS reads the Motion setting from <html data-vzn-motion>.
function markMotion(motion: VznPrefs["motion"]) {
  if (typeof document !== "undefined" && document.documentElement)
    document.documentElement.dataset.vznMotion = motion;
}

markMotion(getVznPrefs().motion);
