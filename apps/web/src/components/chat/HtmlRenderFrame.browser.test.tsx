import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, type Screen } from "../../../test/render";

const assetUrl = vi.hoisted(() => ({ current: "about:blank" }));

vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: () => ({
    _tag: "Success",
    url: assetUrl.current,
    expiresAt: Date.now() + 60 * 60_000,
  }),
}));
vi.mock(import("~/assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrlRefresh: () => async () => "about:blank",
}));

import { selectOpenArtifact, useArtifactViewerStore } from "~/artifactViewerStore";

import { HtmlRenderFrame } from "./HtmlRenderFrame";

function setup() {
  assetUrl.current = "about:blank";
}

const sizeChanged = (height: number) => ({
  jsonrpc: "2.0",
  method: "ui/notifications/size-changed",
  params: { height },
});

const threadRef = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));

describe("HtmlRenderFrame", () => {
  it("shows a render as a tile that opens the full-pane viewer", async () => {
    setup();
    useArtifactViewerStore.setState({ itemByThreadKey: {} });
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "small", title: "Chart", height: 240 }}
        threadRef={threadRef}
        createdAt="2026-12-01T10:00:00Z"
      />,
    );
    const tile = screen.getByRole("button", { name: "Open Chart" });
    await expect.element(tile).toBeVisible();
    // Never the page at full size: the tile is compact and its live thumbnail takes no input.
    expect(tile.element().getBoundingClientRect().height).toBeLessThan(160);
    expect(screen.getByTitle("Chart").element().closest("[inert]")).not.toBeNull();
    await expect.element(screen.getByText("HTML")).toBeVisible();

    await userEvent.click(tile);
    const opened = selectOpenArtifact(useArtifactViewerStore.getState(), threadRef);
    expect(opened?.kind === "html-render" && opened.htmlRender.attachmentId).toBe("small");
  });

  it("opens a dialog where there is no thread to dock", async () => {
    setup();
    const onFullscreenChange = vi.fn();
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "attachment", title: "Report", height: 200 }}
        threadRef={undefined}
        onFullscreenChange={onFullscreenChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Open Report" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    await screen.unmount();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
  });

  it("sizes the thumbnail from the page height it last measured", async () => {
    setup();
    using measured = (() => {
      const html = `<script>parent.postMessage(${JSON.stringify(sizeChanged(300))}, "*");</script>`;
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
    })();
    const frame = () => (
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "measured", title: "Mockup", height: 200 }}
        threadRef={threadRef}
      />
    );
    const thumbnailHeight = (screen: Screen) =>
      screen.getByTitle("Mockup").element().parentElement?.style.height;

    assetUrl.current = measured.url;
    {
      await using first = await render(frame());
      await vi.waitFor(() => expect(thumbnailHeight(first)).toBe("300px"));
    }

    // A page that never reports its height, so only the remembered measurement can size it.
    assetUrl.current = "about:blank";
    await using second = await render(frame());
    await vi.waitFor(() => expect(thumbnailHeight(second)).toBe("300px"));
  });
});
