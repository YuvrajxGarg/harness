import type { ScopedThreadRef } from "@t3tools/contracts";
import { HTML_RENDER_COLUMN_WIDTH, htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import { use, useEffect, useEffectEvent, type ReactNode } from "react";

import {
  artifactViewerBadge,
  artifactViewerItemKey,
  artifactViewerItemName,
  type ArtifactViewerItem,
  selectOpenArtifact,
  useArtifactViewerStore,
} from "~/artifactViewerStore";
import { useAssetUrlState } from "~/assets/assetUrls";
import { useRouteThreadRef } from "~/hooks/useRouteThreadRef";
import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { cn } from "~/lib/utils";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { WorkspaceMutationIdContext } from "./ChatMarkdownMedia";

/** The thumbnail box of a tile. Pages lay out at the reply column width and are scaled into it. */
export const ARTIFACT_TILE_THUMBNAIL_WIDTH = 152;
export const ARTIFACT_TILE_THUMBNAIL_HEIGHT = 100;

export function ArtifactTypeBadge(props: { readonly label: string; readonly className?: string }) {
  return (
    <span
      className={cn(
        "rounded-xs border border-border/70 bg-background/90 px-1 py-px font-medium text-3xs text-muted-foreground uppercase leading-none tracking-wide",
        props.className,
      )}
    >
      {props.label}
    </span>
  );
}

/**
 * A file or artifact an agent made, as a small tile in the chat: a thumbnail, its type and name.
 * It never shows the content at full size; a click opens the full-pane viewer.
 */
export function ArtifactTile(props: {
  readonly item: ArtifactViewerItem;
  /** The thumbnail; inert, so it never takes focus or input. */
  readonly children: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly subtitle?: ReactNode;
}) {
  const gt = useGT();
  const { item } = props;
  const name = artifactViewerItemName(item);
  const key = artifactViewerItemKey(item);
  const revision = item.kind === "html-render" ? item.htmlRender.attachmentId : null;
  const hostRef = useRouteThreadRef();
  const isOpen = useArtifactViewerStore((state) => {
    const open = selectOpenArtifact(state, hostRef ?? item.threadRef);
    return open !== null && artifactViewerItemKey(open) === key;
  });
  const note = useEffectEvent((_key: string, _revision: string | null) =>
    useArtifactViewerStore.getState().noteArtifact(item),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers what the chat showed so the Threads home strip lists it and a newer render of the open page replaces it in the viewer
  useEffect(() => note(key, revision), [key, revision]);
  return (
    <button
      type="button"
      data-artifact-tile
      data-open={isOpen || undefined}
      disabled={props.disabled}
      aria-label={gt("Open {name}", { name })}
      className="group/tile my-1 flex w-fit max-w-full flex-col gap-1.5 rounded-xl border border-border/70 bg-card p-1.5 text-start text-card-foreground outline-none hover:border-border hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60 data-[open]:border-primary/50"
      onClick={() => useArtifactViewerStore.getState().open(hostRef, item)}
    >
      <span
        className="relative block overflow-hidden rounded-lg border border-border/60 bg-background"
        style={{ width: ARTIFACT_TILE_THUMBNAIL_WIDTH, height: ARTIFACT_TILE_THUMBNAIL_HEIGHT }}
      >
        <span className="pointer-events-none absolute inset-0 block" inert>
          {props.children}
        </span>
        <ArtifactTypeBadge label={artifactViewerBadge(item)} className="absolute start-1 top-1" />
      </span>
      <span
        className="block truncate px-0.5 text-xs"
        style={{ maxWidth: ARTIFACT_TILE_THUMBNAIL_WIDTH }}
      >
        {name}
      </span>
      {props.subtitle ? (
        <span
          className="-mt-1 block truncate px-0.5 text-2xs text-muted-foreground"
          style={{ maxWidth: ARTIFACT_TILE_THUMBNAIL_WIDTH }}
        >
          {props.subtitle}
        </span>
      ) : null}
    </button>
  );
}

/** An image file an agent wrote, as a tile. The thumbnail follows the file as it changes. */
export function WorkspaceImageTile(props: {
  readonly threadRef: ScopedThreadRef;
  readonly path: string;
  readonly alt: string;
  readonly hostOnly?: boolean | undefined;
}) {
  const workspaceMutationId = use(WorkspaceMutationIdContext);
  const assetUrl = useAssetUrlState(
    props.threadRef.environmentId,
    {
      _tag: "media-file",
      threadId: props.threadRef.threadId,
      path: props.path,
      ...(props.hostOnly ? { hostOnly: true as const } : {}),
    },
    workspaceMutationId ?? undefined,
  );
  const fileName = props.path.split(/[\\/]/).at(-1) || props.alt || props.path;
  return (
    <ArtifactTile
      item={{
        kind: "image",
        threadRef: props.threadRef,
        path: props.path,
        name: fileName,
        ...(props.hostOnly ? { hostOnly: true } : {}),
      }}
    >
      {assetUrl._tag === "Success" ? (
        <img
          src={assetUrl.url}
          alt={props.alt}
          className="size-full object-cover object-top"
          draggable={false}
        />
      ) : null}
    </ArtifactTile>
  );
}

/** A small still of an item for lists: the image, the page scaled down, or the artifact's type. */
export function ArtifactThumbnail(props: {
  readonly item: ArtifactViewerItem;
  readonly width: number;
  readonly height: number;
}) {
  const { item } = props;
  const image = useAssetUrlState(
    item.kind === "image" ? item.threadRef.environmentId : null,
    item.kind === "image"
      ? {
          _tag: "media-file",
          threadId: item.threadRef.threadId,
          path: item.path,
          ...(item.hostOnly ? { hostOnly: true as const } : {}),
        }
      : null,
  );
  const page = useLongLivedAssetUrl(
    item.kind === "html-render" ? item.threadRef.environmentId : null,
    {
      _tag: "attachment",
      attachmentId: item.kind === "html-render" ? item.htmlRender.attachmentId : "",
      fileName:
        item.kind === "html-render" ? htmlRenderFileName(item.htmlRender.title) : "Page.html",
      mimeType: "text/html",
      disposition: "inline",
    },
  );
  const scale = props.width / HTML_RENDER_COLUMN_WIDTH;
  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-lg border border-border/60 bg-background"
      style={{ width: props.width, height: props.height }}
      aria-hidden
    >
      <span className="pointer-events-none absolute inset-0 block" inert>
        {item.kind === "image" && image._tag === "Success" ? (
          <img src={image.url} alt="" className="size-full object-cover object-top" />
        ) : item.kind === "html-render" && page._tag === "Success" ? (
          <span
            className="block origin-top-left"
            style={{
              width: HTML_RENDER_COLUMN_WIDTH,
              height: Math.ceil(props.height / scale),
              transform: `scale(${scale})`,
            }}
          >
            <HtmlRenderDocument
              src={page.url}
              title={item.htmlRender.title}
              threadRef={item.threadRef}
              className="block size-full"
              containScroll
            />
          </span>
        ) : (
          <span className="flex size-full items-center justify-center bg-gradient-to-br from-muted/40 to-muted font-medium text-muted-foreground text-xs">
            {artifactViewerBadge(item)}
          </span>
        )}
      </span>
    </span>
  );
}
