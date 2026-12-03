import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { DEFAULT_RUNTIME_MODE, type ScopedThreadRef } from "@t3tools/contracts";
import {
  ARTIFACT_PIN_MAX_COMMENT_LENGTH,
  type ArtifactPinMarker,
  type ArtifactPinTarget,
  artifactPinsMessage,
  buildArtifactPinMessage,
} from "@t3tools/shared/artifactPin";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  ArrowUpIcon,
  DownloadIcon,
  EllipsisIcon,
  MessageSquarePlusIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import {
  type ArtifactPin,
  type ArtifactViewerItem,
  artifactViewerBadge,
  artifactPageResource,
  artifactViewerItemKey,
  artifactViewerItemName,
  useArtifactViewerStore,
} from "~/artifactViewerStore";
import { useAssetUrlState } from "~/assets/assetUrls";
import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { readLocalApi } from "~/localApi";
import { newMessageId, randomUUID } from "~/lib/utils";
import { readThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ArtifactViewer } from "../vzn/artifacts/ArtifactViewer";
import { artifactReadAtom } from "../vzn/artifacts/useArtifacts";
import { ArtifactTypeBadge } from "./ArtifactTile";
import { probeArtifactFrame } from "./artifactPinFrame";

const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
// While a comment waits on the agent, the file is re-read this often to catch its new revision.
const PENDING_PIN_POLL_MS = 3_000;
const NO_ARTIFACT_READ = Atom.make(AsyncResult.initial(true));
const NO_HTML_RESOURCE = {
  _tag: "attachment" as const,
  attachmentId: "",
  fileName: "Page.html",
  mimeType: "text/html",
  disposition: "inline" as const,
};

interface Draft {
  /** Where the box sits, in pixels of the pane body. */
  readonly left: number;
  readonly top: number;
  /** Where the pin goes, as fractions of the page or image. */
  readonly x: number;
  readonly y: number;
  readonly pageX?: number | undefined;
  readonly pageY?: number | undefined;
  readonly hostDrawn: boolean;
  readonly target: ArtifactPinTarget;
}

function usePinCommentSend() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return async (threadRef: ScopedThreadRef, text: string) => {
    const shell = readThreadShell(threadRef);
    // A message to a running thread steers it; to an idle one it starts a turn.
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", attachments: [], text },
        runtimeMode: shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: shell?.interactionMode ?? "default",
        createdAt: new Date().toISOString(),
      },
    });
    return result._tag === "Success";
  };
}

/** The open item's file: its URL and current revision, re-read while comments are pending. */
function usePaneSource(item: ArtifactViewerItem, polling: boolean, reloadNonce: number) {
  const registry = useContext(RegistryContext);
  const [tick, setTick] = useState(0);
  const environmentId = item.threadRef.environmentId;
  const readAtom =
    item.kind === "artifact"
      ? artifactReadAtom(environmentId, item.projectId, item.artifactId, null)
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the agent edits the file on the host, so it is re-read while a pinned comment waits for that edit
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => {
      if (readAtom !== null) registry.refresh(readAtom);
      else setTick((value) => value + 1);
    }, PENDING_PIN_POLL_MS);
    return () => clearInterval(timer);
  }, [polling, readAtom, registry]);
  const htmlResource =
    item.kind === "html-render"
      ? {
          _tag: "attachment" as const,
          attachmentId: item.htmlRender.attachmentId,
          fileName: htmlRenderFileName(item.htmlRender.title),
          mimeType: "text/html",
          disposition: "inline" as const,
        }
      : null;
  // A null environment asks for nothing; the hook still needs a resource of the right shape.
  const htmlUrl = useLongLivedAssetUrl(
    htmlResource === null ? null : environmentId,
    htmlResource ?? NO_HTML_RESOURCE,
  );
  const imageUrl = useAssetUrlState(
    item.kind === "image" ? environmentId : null,
    item.kind === "image"
      ? {
          _tag: "media-file",
          threadId: item.threadRef.threadId,
          path: item.path,
          ...(item.hostOnly ? { hostOnly: true as const } : {}),
        }
      : null,
    `${reloadNonce}:${polling ? tick : 0}`,
  );
  const pageUrl = useAssetUrlState(
    item.kind === "page" ? environmentId : null,
    item.kind === "page" ? artifactPageResource(item) : null,
    `${reloadNonce}:${polling ? tick : 0}`,
  );
  const artifactRead = useAtomValue(readAtom ?? NO_ARTIFACT_READ);
  if (item.kind === "html-render") {
    return {
      url: htmlUrl._tag === "Success" ? htmlUrl.url : null,
      failed: htmlUrl._tag === "Failure",
      revision: item.htmlRender.attachmentId,
      updatedAt: item.createdAt ?? null,
    };
  }
  if (item.kind === "image") {
    const fileRevision = imageUrl._tag === "Success" ? (imageUrl.fileRevision ?? null) : null;
    return {
      url:
        imageUrl._tag === "Success"
          ? `${imageUrl.url}${imageUrl.url.includes("?") ? "&" : "?"}file-revision=${encodeURIComponent(fileRevision ?? String(reloadNonce))}`
          : null,
      failed: imageUrl._tag === "Failure",
      revision: fileRevision,
      updatedAt: item.createdAt ?? null,
    };
  }
  if (item.kind === "page") {
    return {
      url: pageUrl._tag === "Success" ? pageUrl.url : null,
      failed: pageUrl._tag === "Failure",
      revision: pageUrl._tag === "Success" ? (pageUrl.fileRevision ?? null) : null,
      updatedAt: item.createdAt ?? null,
    };
  }
  const data = AsyncResult.getOrElse(artifactRead, () => null);
  return {
    url: null,
    failed: artifactRead._tag === "Failure",
    revision: data?.version === undefined ? null : String(data.version),
    updatedAt: data?.artifact?.updatedAt ?? item.createdAt ?? null,
  };
}

/**
 * The full-pane viewer over the chat: header with type, name, age, download and actions; the
 * file in the middle; zoom, comment and close at the bottom. In comment mode a click on the file
 * opens a box at that spot, and the comment goes to the item's thread as a steer message. Its pin
 * stays until the file changes, then the viewer reloads in place and the pin resolves.
 */
export function ArtifactPane(props: {
  readonly item: ArtifactViewerItem;
  readonly hostRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { item } = props;
  const itemKey = artifactViewerItemKey(item);
  const name = artifactViewerItemName(item);
  const badge = artifactViewerBadge(item);
  const [zoom, setZoom] = useState(1);
  const [commenting, setCommenting] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const allPins = useArtifactViewerStore((state) => state.pins);
  const pins = allPins.filter((pin) => pin.itemKey === itemKey);
  const pending = pins.some((pin) => pin.state === "pending");
  const pinnedToHome = useArtifactViewerStore((state) =>
    state.pinned.some((entry) => entry.key === itemKey),
  );
  const source = usePaneSource(item, pending, reloadNonce);
  const send = usePinCommentSend();
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);

  const observeRevision = useEffectEvent((revision: string | null) =>
    useArtifactViewerStore.getState().observeRevision(itemKey, revision),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new revision of the file resolves the comments made on the old one
  useEffect(() => observeRevision(source.revision), [source.revision]);

  const close = () => useArtifactViewerStore.getState().close(props.hostRef);
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (draft !== null) setDraft(null);
    else if (commenting) setCommenting(false);
    else close();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the comment box, then comment mode, then the viewer
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // Pages draw pins themselves, so they scroll with the content; host-drawn ones stay out.
  const markerKey = JSON.stringify(
    pins
      .filter((pin) => !pin.hostDrawn)
      .map(({ x, y, pageX, pageY, state }) => ({ x, y, pageX, pageY, state })),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sandboxed page draws the pins, and a reloaded page needs them again
  useEffect(() => {
    const markers = JSON.parse(markerKey) as ReadonlyArray<ArtifactPinMarker>;
    const body = bodyRef.current;
    const post = () =>
      body?.querySelector("iframe")?.contentWindow?.postMessage(artifactPinsMessage(markers), "*");
    post();
    if (!body) return;
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLIFrameElement) post();
    };
    body.addEventListener("load", onLoad, true);
    return () => body.removeEventListener("load", onLoad, true);
  }, [markerKey, bodyRef]);

  // The layer sits exactly over the page or image, so its box is the file's box.
  const pickSpot = async (event: ReactMouseEvent<HTMLDivElement>) => {
    const body = bodyRef.current;
    const layerElement = event.currentTarget;
    const rect = layerElement.getBoundingClientRect();
    if (body === null || rect.width === 0 || rect.height === 0) return;
    const bodyRect = body.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(event.clientX - bodyRect.left + body.scrollLeft, body.scrollWidth - 296),
    );
    const top = Math.max(8, event.clientY - bodyRect.top + body.scrollTop + 8);
    const fx = (event.clientX - rect.left) / rect.width;
    const fy = (event.clientY - rect.top) / rect.height;
    const image = layerElement.parentElement?.querySelector("img[data-artifact-image]");
    if (image instanceof HTMLImageElement) {
      setDraft({
        left,
        top,
        x: fx,
        y: fy,
        hostDrawn: true,
        target: {
          kind: "image",
          x: fx,
          y: fy,
          width: image.naturalWidth || undefined,
          height: image.naturalHeight || undefined,
        },
      });
      return;
    }
    const frame = layerElement.parentElement?.querySelector("iframe");
    if (!frame) return;
    // Measured on the frame itself, in CSS pixels inside it, whatever zoom the pane applies.
    const frameRect = frame.getBoundingClientRect();
    if (frameRect.width === 0 || frameRect.height === 0) return;
    const scale = frameRect.width / Math.max(frame.clientWidth, 1);
    const viewportX = (event.clientX - frameRect.left) / scale;
    const viewportY = (event.clientY - frameRect.top) / scale;
    const viewport = {
      x: Math.min(1, Math.max(0, (event.clientX - frameRect.left) / frameRect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - frameRect.top) / frameRect.height)),
    };
    const probe = await probeArtifactFrame(frame, viewportX, viewportY);
    setDraft({
      left,
      top,
      x: probe?.x ?? viewport.x,
      y: probe?.y ?? viewport.y,
      pageX: probe?.pageX,
      pageY: probe?.pageY,
      hostDrawn: probe === null,
      target: {
        kind: "page",
        viewport,
        viewportSize: { width: frame.clientWidth, height: frame.clientHeight },
        probe,
      },
    });
  };
  const commentLayer = commenting ? (
    // Takes the click before the page sees it, so comment mode never presses the page's buttons.
    <div
      data-artifact-comment-layer
      className="absolute inset-0 z-10 cursor-crosshair"
      onClick={(event) => void pickSpot(event)}
    />
  ) : null;

  const submit = async () => {
    const text = comment.trim();
    if (draft === null || text === "" || sending) return;
    setSending(true);
    const location =
      item.kind === "image" || item.kind === "page"
        ? item.path
        : item.kind === "artifact"
          ? `VZN artifact id "${item.artifactId}"`
          : `html_render attachment ${item.htmlRender.attachmentId}`;
    const message = buildArtifactPinMessage({
      subject: { name, location, typeLabel: badge },
      target: draft.target,
      comment: text,
    });
    const sent = await send(item.threadRef, message);
    setSending(false);
    if (!sent) {
      toastManager.add({ type: "error", title: gt("Couldn't send the comment") });
      return;
    }
    useArtifactViewerStore.getState().addPin({
      id: randomUUID(),
      itemKey,
      x: draft.x,
      y: draft.y,
      pageX: draft.pageX,
      pageY: draft.pageY,
      comment: text,
      revision: source.revision,
      state: "pending",
      hostDrawn: draft.hostDrawn,
    });
    setDraft(null);
    setComment("");
  };

  const download = async () => {
    if (source.url === null) return;
    try {
      const response = await fetch(source.url);
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download =
        item.kind === "html-render"
          ? htmlRenderFileName(name)
          : item.kind === "image" || item.kind === "page"
            ? (item.path.split(/[\\/]/).at(-1) ?? name)
            : name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch {
      toastManager.add({ type: "error", title: gt("Download failed") });
    }
  };
  const openExternally = (url: string) => {
    const api = readLocalApi();
    if (api) void api.shell.openExternal(url).catch(() => undefined);
    else window.open(url, "_blank", "noopener");
  };
  const copyLink = async () => {
    const link = source.url ?? (item.kind === "image" ? item.path : null);
    if (link === null) return;
    await navigator.clipboard.writeText(link).catch(() => undefined);
    toastManager.add({ type: "success", title: gt("Link copied") });
  };

  const zoomIndex = ZOOM_LEVELS.indexOf(zoom as (typeof ZOOM_LEVELS)[number]);
  const hostPins = pins.filter((pin) => pin.hostDrawn);

  let content: ReactNode;
  if (item.kind === "artifact") {
    content = (
      <div className="flex size-full min-h-0 flex-col" style={{ zoom }}>
        <ArtifactViewer
          key={reloadNonce}
          threadRef={item.threadRef}
          projectId={item.projectId}
          artifactId={item.artifactId}
          frameOverlay={
            <>
              <HostPins pins={hostPins} />
              {commentLayer}
            </>
          }
        />
      </div>
    );
  } else if (source.url === null) {
    content = (
      <div className="flex size-full items-center justify-center text-muted-foreground text-sm">
        {source.failed ? <T>This file is unavailable. Reconnect and try again.</T> : <Spinner />}
      </div>
    );
  } else if (item.kind === "html-render" || item.kind === "page") {
    content = (
      <div className="relative" style={{ zoom, width: `${100 / zoom}%`, height: `${100 / zoom}%` }}>
        <HtmlRenderDocument
          key={`${item.kind === "page" ? (source.revision ?? item.path) : item.htmlRender.attachmentId}:${reloadNonce}`}
          src={source.url}
          title={name}
          threadRef={item.threadRef}
          className="block size-full bg-background"
        />
        <HostPins pins={hostPins} />
        {commentLayer}
      </div>
    );
  } else {
    content = (
      <div className="flex min-h-full items-center justify-center p-6">
        <div
          className="relative inline-block"
          style={
            natural === null || zoom === 1
              ? { maxWidth: "100%" }
              : { width: natural.width * zoom, flexShrink: 0 }
          }
        >
          <img
            data-artifact-image
            src={source.url}
            alt={name}
            className="block h-auto rounded-md shadow-sm"
            // At 100% the image fits the pane; zoom sizes it from its natural width.
            style={
              natural === null || zoom === 1
                ? { maxWidth: "100%", maxHeight: "calc(100vh - 12rem)" }
                : { width: "100%" }
            }
            draggable={false}
            onLoad={(event) =>
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
          />
          <HostPins pins={hostPins} />
          {commentLayer}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label={gt("{name} viewer", { name })}
      data-artifact-pane
      className="absolute inset-0 z-50 flex flex-col bg-background"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <ArtifactTypeBadge label={badge} />
        <h2 className="min-w-0 truncate font-medium text-sm">{name}</h2>
        {source.updatedAt ? (
          <span className="shrink-0 text-muted-foreground text-xs">
            {formatRelativeTimeLabel(source.updatedAt)}
          </span>
        ) : null}
        {pending ? (
          <span className="flex shrink-0 items-center gap-1.5 text-info-foreground text-xs">
            <Spinner className="size-3" />
            <T>Agent is editing</T>
          </span>
        ) : null}
        <span className="flex-1" />
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt("Download")}
          disabled={source.url === null}
          onClick={() => void download()}
        >
          <DownloadIcon />
        </Button>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt("More actions")} />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem
              disabled={source.url === null && item.kind !== "image"}
              onClick={() => void copyLink()}
            >
              <T>Copy link</T>
            </MenuItem>
            <MenuItem
              disabled={source.url === null}
              onClick={() => source.url && openExternally(source.url)}
            >
              <T>Open in browser</T>
            </MenuItem>
            <MenuItem
              disabled={source.url === null}
              onClick={() =>
                source.url &&
                window.open(source.url, "_blank", "popup,noopener,width=1100,height=800")
              }
            >
              <T>Open in new window</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => useArtifactViewerStore.getState().togglePinned(item)}>
              {pinnedToHome ? <T>Unpin</T> : <T>Pin</T>}
            </MenuItem>
            <MenuItem onClick={() => setReloadNonce((value) => value + 1)}>
              <T>Reload file</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
        <Button size="icon-sm" variant="ghost-muted" aria-label={gt("Close")} onClick={close}>
          <XIcon />
        </Button>
      </header>
      <div ref={bodyRef} className="relative min-h-0 flex-1 overflow-auto bg-muted/30">
        {content}
        {draft !== null ? (
          <form
            className="absolute z-20 grid w-72 gap-2 rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl"
            style={{ left: draft.left, top: draft.top }}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <textarea
              autoFocus
              value={comment}
              maxLength={ARTIFACT_PIN_MAX_COMMENT_LENGTH}
              aria-label={gt("Comment on this spot")}
              placeholder={gt("Comment on this spot…")}
              rows={2}
              className="min-h-12 resize-none bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
              onChange={(event) => setComment(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <div className="flex items-center justify-between">
              <Button size="xs" variant="ghost-muted" type="button" onClick={() => setDraft(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                size="icon-xs"
                type="submit"
                aria-label={gt("Send comment")}
                disabled={comment.trim() === "" || sending}
              >
                {sending ? <Spinner className="size-3" /> : <ArrowUpIcon />}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-xl border bg-popover/95 p-1 shadow-lg backdrop-blur">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt("Zoom out")}
            disabled={zoomIndex <= 0}
            onClick={() => setZoom(ZOOM_LEVELS[Math.max(0, zoomIndex - 1)] ?? 1)}
          >
            <ZoomOutIcon />
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt("Reset zoom")}
            className="min-w-12"
            onClick={() => setZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </Button>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt("Zoom in")}
            disabled={zoomIndex >= ZOOM_LEVELS.length - 1}
            onClick={() =>
              setZoom(ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, zoomIndex + 1)] ?? 1)
            }
          >
            <ZoomInIcon />
          </Button>
          <Button
            size="icon-sm"
            variant={commenting ? "default" : "ghost-muted"}
            aria-label={gt("Comment on a spot")}
            aria-pressed={commenting}
            onClick={() => {
              setCommenting((value) => !value);
              setDraft(null);
            }}
          >
            <MessageSquarePlusIcon />
          </Button>
          <Button size="icon-sm" variant="ghost-muted" aria-label={gt("Close")} onClick={close}>
            <XIcon />
          </Button>
        </div>
      </div>
    </section>
  );
}

function HostPins(props: { readonly pins: ReadonlyArray<ArtifactPin> }) {
  return props.pins.map((pin) => (
    <span
      key={pin.id}
      data-artifact-pin={pin.state}
      aria-label={pin.comment}
      className="pointer-events-none absolute z-10 size-4.5 -translate-y-full rounded-full rounded-bl-none border-2 border-white shadow-md data-[artifact-pin=pending]:bg-info data-[artifact-pin=resolved]:bg-success"
      style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
    />
  ));
}
