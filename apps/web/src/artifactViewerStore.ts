import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AssetResource, ScopedThreadRef, VznArtifactType } from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/** Something an agent made that opens in the full-pane viewer. */
export type ArtifactViewerItem =
  | {
      readonly kind: "html-render";
      readonly threadRef: ScopedThreadRef;
      readonly htmlRender: HtmlRenderReference;
      readonly createdAt?: string | undefined;
    }
  | {
      readonly kind: "image";
      readonly threadRef: ScopedThreadRef;
      /** An absolute path, or one relative to the thread's workspace. */
      readonly path: string;
      readonly name: string;
      /** A relative path resolved on the host only. */
      readonly hostOnly?: boolean | undefined;
      readonly createdAt?: string | undefined;
    }
  | {
      /** A report in the thread's project or Space folder. Markdown opens in the files viewer. */
      readonly kind: "page";
      readonly threadRef: ScopedThreadRef;
      /** Relative to `root`, or else the thread's workspace; the server signs nothing outside it. */
      readonly path: string;
      /** The Space's folder, when the page is there whatever folder the thread runs in. */
      readonly root?: string | undefined;
      readonly name: string;
      readonly createdAt?: string | undefined;
    }
  | {
      readonly kind: "artifact";
      readonly threadRef: ScopedThreadRef;
      readonly projectId: string;
      readonly artifactId: string;
      readonly title: string;
      readonly type: VznArtifactType;
      readonly language?: string | undefined;
      readonly createdAt?: string | undefined;
    };

/**
 * An item's identity across revisions. A page an agent renders again under the same title in the
 * same thread is the same item, so the viewer swaps to the new render in place.
 */
export function artifactViewerItemKey(item: ArtifactViewerItem): string {
  const thread = scopedThreadKey(item.threadRef);
  switch (item.kind) {
    case "html-render":
      return `render:${thread}:${item.htmlRender.title}`;
    case "image":
      return `image:${thread}:${item.path}`;
    case "page":
      return item.root === undefined
        ? `page:${thread}:${item.path}`
        : `page:${item.threadRef.environmentId}:${item.root}:${item.path}`;
    case "artifact":
      return `artifact:${item.threadRef.environmentId}:${item.projectId}:${item.artifactId}`;
  }
}

/** The file a page is served from: in its `root` folder, or else the thread's workspace. */
export function artifactPageResource(
  item: Extract<ArtifactViewerItem, { readonly kind: "page" }>,
): AssetResource {
  return item.root === undefined
    ? { _tag: "workspace-file", threadId: item.threadRef.threadId, path: item.path }
    : { _tag: "draft-workspace-file", cwd: item.root, path: item.path };
}

export function artifactViewerItemName(item: ArtifactViewerItem): string {
  switch (item.kind) {
    case "html-render":
      return item.htmlRender.title;
    case "image":
    case "page":
      return item.name;
    case "artifact":
      return item.title;
  }
}

const ARTIFACT_TYPE_BADGES: Record<VznArtifactType, string> = {
  html: "HTML",
  markdown: "MD",
  code: "CODE",
  svg: "SVG",
  mermaid: "DIAGRAM",
  react: "JSX",
};

/** The short type label on a tile and in the viewer header, such as PNG or HTML. */
export function artifactViewerBadge(item: ArtifactViewerItem): string {
  switch (item.kind) {
    case "html-render":
      return "HTML";
    case "page":
      return /\.md$/i.test(item.path) ? "MD" : "HTML";
    case "image": {
      const extension = /\.([A-Za-z0-9]{1,5})$/.exec(item.path.split(/[?#]/, 1)[0] ?? "")?.[1];
      const upper = extension?.toUpperCase();
      return upper === "JPEG" ? "JPG" : (upper ?? "IMAGE");
    }
    case "artifact":
      return item.type === "code" && item.language
        ? item.language.toUpperCase().slice(0, 8)
        : ARTIFACT_TYPE_BADGES[item.type];
  }
}

export interface ArtifactPin {
  readonly id: string;
  readonly itemKey: string;
  /** Fractions of the page or image, 0..1. */
  readonly x: number;
  readonly y: number;
  /** Page coordinates in CSS pixels, when the page reported them. */
  readonly pageX?: number | undefined;
  readonly pageY?: number | undefined;
  readonly comment: string;
  /** The revision the comment was made on. Any other revision resolves it. */
  readonly revision: string | null;
  readonly state: "pending" | "resolved";
  /** Drawn by the host when the page could not place it in its own coordinates. */
  readonly hostDrawn: boolean;
}

/** Pins on `itemKey` made on a revision other than `revision` are done: the file changed. */
export function resolvePins(
  pins: ReadonlyArray<ArtifactPin>,
  itemKey: string,
  revision: string | null,
): ReadonlyArray<ArtifactPin> {
  if (revision === null) return pins;
  let changed = false;
  const next = pins.map((pin) => {
    if (pin.itemKey !== itemKey || pin.state !== "pending" || pin.revision === revision) return pin;
    changed = true;
    return { ...pin, state: "resolved" as const };
  });
  return changed ? next : pins;
}

export interface RecentArtifact {
  readonly key: string;
  readonly item: ArtifactViewerItem;
  readonly seenAt: number;
}

const MAX_RECENT = 40;

/** Newest first, one entry per item; a newer revision of an item replaces the old one. */
export function rememberRecentArtifact(
  recent: ReadonlyArray<RecentArtifact>,
  item: ArtifactViewerItem,
  seenAt: number,
): ReadonlyArray<RecentArtifact> {
  const key = artifactViewerItemKey(item);
  const existing = recent.find((entry) => entry.key === key);
  if (existing && sameRevision(existing.item, item)) return recent;
  return [{ key, item, seenAt }, ...recent.filter((entry) => entry.key !== key)].slice(
    0,
    MAX_RECENT,
  );
}

function sameRevision(left: ArtifactViewerItem, right: ArtifactViewerItem) {
  return left.kind === "html-render" && right.kind === "html-render"
    ? left.htmlRender.attachmentId === right.htmlRender.attachmentId
    : true;
}

/** Whether `next` is a newer render of `open`, so the viewer shows it in place. */
function replacesOpenRender(open: ArtifactViewerItem, next: ArtifactViewerItem): boolean {
  return (
    open.kind === "html-render" &&
    next.kind === "html-render" &&
    artifactViewerItemKey(open) === artifactViewerItemKey(next) &&
    open.htmlRender.attachmentId !== next.htmlRender.attachmentId &&
    (next.createdAt ?? "") >= (open.createdAt ?? "")
  );
}

interface ArtifactViewerState {
  /** The open item of each chat, by the key of the thread it was opened in. */
  readonly itemByThreadKey: Readonly<Record<string, ArtifactViewerItem>>;
  readonly pins: ReadonlyArray<ArtifactPin>;
  readonly recent: ReadonlyArray<RecentArtifact>;
  /** Item keys opened in this session; the strip marks the others New. */
  readonly viewed: ReadonlyArray<string>;
  /** What the reader pinned to the Threads home strip; kept across restarts. */
  readonly pinned: ReadonlyArray<RecentArtifact>;
  /** Opens `item` in `host`'s chat; with no chat on screen, in the chat of the item's thread. */
  readonly open: (host: ScopedThreadRef | null, item: ArtifactViewerItem) => void;
  readonly close: (host: ScopedThreadRef) => void;
  readonly addPin: (pin: ArtifactPin) => void;
  readonly removePin: (id: string) => void;
  /** The viewer saw `revision` of `itemKey`: pins made on an older one resolve. */
  readonly observeRevision: (itemKey: string, revision: string | null) => void;
  /** A tile showed `item`; a newer render of the open item replaces it in place. */
  readonly noteArtifact: (item: ArtifactViewerItem) => void;
  readonly togglePinned: (item: ArtifactViewerItem) => void;
  /** Moves a pin saved under `oldKey` to the item it stands for, so it can be unpinned. */
  readonly movePin: (oldKey: string, item: ArtifactViewerItem) => void;
}

export const useArtifactViewerStore = create<ArtifactViewerState>()(
  persist(
    (set) => ({
      itemByThreadKey: {},
      pins: [],
      recent: [],
      pinned: [],
      viewed: [],
      open: (host, item) =>
        set((state) => {
          const key = artifactViewerItemKey(item);
          return {
            itemByThreadKey: {
              ...state.itemByThreadKey,
              [scopedThreadKey(host ?? item.threadRef)]: item,
            },
            viewed: state.viewed.includes(key)
              ? state.viewed
              : [key, ...state.viewed].slice(0, MAX_RECENT * 2),
          };
        }),
      close: (host) =>
        set((state) => {
          const threadKey = scopedThreadKey(host);
          if (!(threadKey in state.itemByThreadKey)) return state;
          const { [threadKey]: _closed, ...itemByThreadKey } = state.itemByThreadKey;
          return { itemByThreadKey };
        }),
      addPin: (pin) => set((state) => ({ pins: [...state.pins, pin] })),
      removePin: (id) => set((state) => ({ pins: state.pins.filter((pin) => pin.id !== id) })),
      observeRevision: (itemKey, revision) =>
        set((state) => {
          const pins = resolvePins(state.pins, itemKey, revision);
          return pins === state.pins ? state : { pins };
        }),
      noteArtifact: (item) =>
        set((state) => {
          const recent = rememberRecentArtifact(state.recent, item, Date.now());
          let replacesOpen = false;
          const itemByThreadKey = Object.fromEntries(
            Object.entries(state.itemByThreadKey).map(([threadKey, open]) => {
              if (!replacesOpenRender(open, item)) return [threadKey, open];
              replacesOpen = true;
              return [threadKey, item];
            }),
          );
          if (recent === state.recent && !replacesOpen) return state;
          return {
            recent,
            ...(replacesOpen && item.kind === "html-render"
              ? {
                  itemByThreadKey,
                  pins: resolvePins(
                    state.pins,
                    artifactViewerItemKey(item),
                    item.htmlRender.attachmentId,
                  ),
                }
              : {}),
          };
        }),
      movePin: (oldKey, item) =>
        set((state) => {
          const key = artifactViewerItemKey(item);
          const old = state.pinned.find((entry) => entry.key === oldKey);
          if (old === undefined || oldKey === key) return state;
          const has = state.pinned.some((entry) => entry.key === key);
          return {
            pinned: state.pinned.flatMap((entry) =>
              entry !== old ? [entry] : has ? [] : [{ ...old, key, item }],
            ),
          };
        }),
      togglePinned: (item) =>
        set((state) => {
          const key = artifactViewerItemKey(item);
          return {
            pinned: state.pinned.some((entry) => entry.key === key)
              ? state.pinned.filter((entry) => entry.key !== key)
              : [{ key, item, seenAt: Date.now() }, ...state.pinned].slice(0, MAX_RECENT),
          };
        }),
    }),
    {
      name: "t3code:artifact-viewer:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? null : window.localStorage),
      ),
      partialize: (state) => ({ pinned: state.pinned }),
    },
  ),
);

export function selectOpenArtifact(
  state: Pick<ArtifactViewerState, "itemByThreadKey">,
  host: ScopedThreadRef | null,
): ArtifactViewerItem | null {
  return host === null ? null : (state.itemByThreadKey[scopedThreadKey(host)] ?? null);
}
