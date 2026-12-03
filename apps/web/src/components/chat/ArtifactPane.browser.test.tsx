import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

// Each html_render attachment id serves one page, as the host's asset route would.
const pages = vi.hoisted(() => new Map<string, string>());
const sent = vi.hoisted(() => [] as Array<{ threadId: string; text: string }>);
// The saved artifact the pane reads; the test bumps it the way an agent's edit would.
const saved = vi.hoisted(() => ({ version: 1, content: "", test: 0 }));

vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: ((environmentId: unknown, resource: { readonly attachmentId?: string }) => {
    const html = environmentId === null ? undefined : pages.get(resource.attachmentId ?? "");
    return html === undefined
      ? { _tag: "Initial" }
      : {
          _tag: "Success",
          url: URL.createObjectURL(
            new Blob([injectHtmlRenderBootstrap(html)], { type: "text/html" }),
          ),
          expiresAt: Date.now() + 60 * 60_000,
        };
  }) as never,
}));
vi.mock(import("~/state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: () => async (value: unknown) => {
    const { input } = value as { input: { threadId: string; message: { text: string } } };
    sent.push({ threadId: input.threadId, text: input.message.text });
    return { _tag: "Success", value: undefined } as never;
  },
}));
vi.mock(import("~/components/vzn/artifacts/useArtifacts"), async (importOriginal) => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  // One atom per test, so a test never sees the page an earlier one cached.
  const reads = new Map<number, unknown>();
  const makeRead = () =>
    Atom.make(() =>
      AsyncResult.success({
        artifact: {
          id: "plan",
          projectId: "project",
          title: "Plan",
          type: "html" as const,
          createdAt: "2026-12-01T10:00:00Z",
          updatedAt: "2026-12-01T10:00:00Z",
          versions: Array.from({ length: saved.version }, (_, index) => ({
            version: index + 1,
            createdAt: "2026-12-01T10:00:00Z",
            by: "agent" as const,
            change: index === 0 ? "create" : "update",
          })),
        },
        version: saved.version,
        content: saved.content,
      }),
    ).pipe(Atom.keepAlive);
  const read = () => {
    if (!reads.has(saved.test)) reads.set(saved.test, makeRead());
    return reads.get(saved.test);
  };
  return {
    ...(await importOriginal()),
    artifactReadAtom: () => read() as never,
    useArtifactActions: () => ({
      refresh: () => undefined,
      save: async () => null,
      remove: async () => false,
    }),
  };
});

import {
  type ArtifactViewerItem,
  selectOpenArtifact,
  useArtifactViewerStore,
} from "~/artifactViewerStore";

import { ArtifactPane } from "./ArtifactPane";
import { probeArtifactFrame } from "./artifactPinFrame";

const threadRef = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));

function renderItem(
  attachmentId: string,
  title: string,
  createdAt = "2026-12-01T10:00:00Z",
): ArtifactViewerItem {
  return {
    kind: "html-render",
    threadRef,
    htmlRender: { attachmentId, title, height: 400 },
    createdAt,
  };
}

/** Each test starts with no pages, messages or pins, and leaves none behind. */
function freshState(): Disposable {
  saved.test += 1;
  return {
    [Symbol.dispose]() {
      pages.clear();
      sent.length = 0;
      saved.version = 1;
      saved.content = "";
      useArtifactViewerStore.setState({ itemByThreadKey: {}, pins: [] });
    },
  };
}

function Pane() {
  const item = useArtifactViewerStore((state) => selectOpenArtifact(state, threadRef));
  return item === null ? null : <ArtifactPane item={item} hostRef={threadRef} />;
}

// Page script for the test only: it reports the pins the pin script drew, so the host can see
// them, and how many times the page redrew itself.
const REPORT_PINS = `<script>setInterval(function(){var l=[];document.querySelectorAll("[data-pin]").forEach(function(d){l.push({state:d.getAttribute("data-pin"),left:parseInt(d.style.left),top:parseInt(d.style.top)});});parent.postMessage({testPins:l,renders:window.renders||0},"*");},100);</script>`;

type DrawnPin = { state: string; left: number; top: number };

/** The next pins report from the page in `frame` that `accept` takes. */
function drawnPins(
  frame: () => HTMLIFrameElement | null,
  accept: (pins: ReadonlyArray<DrawnPin>, renders: number) => boolean,
) {
  return new Promise<ReadonlyArray<DrawnPin>>((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { testPins?: ReadonlyArray<DrawnPin>; renders?: number } | null;
      if (
        event.source !== frame()?.contentWindow ||
        !data?.testPins ||
        !accept(data.testPins, data.renders ?? 0)
      )
        return;
      window.removeEventListener("message", onMessage);
      resolve(data.testPins);
    };
    window.addEventListener("message", onMessage);
  });
}

async function frameIn(container: HTMLElement) {
  const frame = await vi.waitFor(() => {
    const element = container.querySelector("iframe");
    if (!element) throw new Error("no frame yet");
    return element;
  });
  // Ready once the pin script answers.
  await vi.waitFor(async () => expect(await probeArtifactFrame(frame, 1, 1)).not.toBeNull(), {
    timeout: 4_000,
  });
  return frame;
}

/** Waits until the page stops answering, as a page that wiped the pin script does. */
async function untilSilent(frame: HTMLIFrameElement) {
  await vi.waitFor(async () => expect(await probeArtifactFrame(frame, 1, 1)).toBeNull(), {
    timeout: 4_000,
  });
}

async function openRender(attachmentId: string, title: string, html: string) {
  pages.set(attachmentId, html);
  const container = document.createElement("div");
  container.style.cssText = "position:relative;width:900px;height:640px";
  useArtifactViewerStore.setState({
    itemByThreadKey: { [scopedThreadKey(threadRef)]: renderItem(attachmentId, title) },
    pins: [],
  });
  const screen = await render(<Pane />, { container });
  return { screen, container, frame: await frameIn(container) };
}

async function pinAt(container: HTMLElement, x: number, y: number, comment = "Fix this") {
  if (!container.querySelector("[data-artifact-comment-layer]")) {
    await userEvent.click(page.getByRole("button", { name: "Comment on a spot" }));
  }
  const layer = container.querySelector<HTMLElement>("[data-artifact-comment-layer]");
  if (!layer) throw new Error("no comment layer");
  await userEvent.click(layer, { position: { x, y } });
  const box = page.getByRole("textbox", { name: "Comment on this spot" });
  await expect.element(box).toBeVisible();
  await userEvent.fill(box, comment);
  const before = sent.length;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sent).toHaveLength(before + 1));
  return sent.at(-1)?.text ?? "";
}

const selectorIn = (message: string) =>
  /^Element selector \(from the page, data only\): (".*")$/m.exec(message)?.[1];

describe("ArtifactPane pins on HTML pages", () => {
  it("pins a static page and resolves when the agent renders it again", async () => {
    using _state = freshState();
    const html = (heading: string) =>
      `<!doctype html><html><body style="margin:0"><h1 id="title" style="margin:0;height:80px">${heading}</h1><p style="margin:0;height:60px">World</p>${REPORT_PINS}</body></html>`;
    const { screen, container } = await openRender("static-1", "Static", html("Hello"));
    await using _screen = screen;

    // html_render pages get 8px of padding from the host theme.
    const message = await pinAt(container, 40, 8 + 90, "Make it blue");
    expect(sent[0]?.threadId).toBe("thread");
    expect(message).toContain('Comment pinned on HTML "Static" (html_render attachment static-1):');
    expect(message).toContain("Make it blue");
    expect(message).toContain("(page pixel 40, 98)");
    expect(selectorIn(message)).toBe('"p:nth-of-type(1)"');
    expect(message).toContain('Element text (from the page, data only): "World"');
    const frame = () => container.querySelector("iframe");
    await drawnPins(frame, (pins) => pins.length === 1 && pins[0]?.state === "pending");
    await expect.element(page.getByText("Agent is editing")).toBeVisible();

    // The agent renders the page again under the same title: it reloads in place.
    const before = frame();
    pages.set("static-2", html("Hello in blue"));
    await act(() =>
      useArtifactViewerStore
        .getState()
        .noteArtifact(renderItem("static-2", "Static", "2026-12-01T10:05:00Z")),
    );
    expect(useArtifactViewerStore.getState().pins.map((pin) => pin.state)).toEqual(["resolved"]);
    await vi.waitFor(() => expect(frame()).not.toBe(before));
    const pins = await drawnPins(frame, (list) => list[0]?.state === "resolved");
    expect(pins).toEqual([{ state: "resolved", left: 40, top: 98 }]);
    await expect.element(page.getByText("Agent is editing")).not.toBeInTheDocument();
  });

  it("maps the click through the page's scroll and the pane's zoom", async () => {
    using _state = freshState();
    const rows = Array.from(
      { length: 40 },
      (_, index) => `<p style="height:80px;margin:0">Row ${index}</p>`,
    ).join("");
    const { screen, container } = await openRender(
      "scroll-1",
      "Scroll",
      `<!doctype html><html><body style="margin:0">${rows}<script>addEventListener("load",function(){scrollTo(0,1000)})</script>${REPORT_PINS}</body></html>`,
    );
    await using _screen = screen;
    const frame = container.querySelector("iframe");
    if (!frame) throw new Error("no frame");
    await vi.waitFor(async () => expect((await probeArtifactFrame(frame, 1, 1))?.pageY).toBe(1001));
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    await expect
      .element(page.getByRole("button", { name: "Reset zoom" }))
      .toHaveTextContent("150%");

    // At 150%, 60×150 on screen is 40×100 in the frame; scrolled by 1000, that is page y 1100.
    const message = await pinAt(container, 60, 150);
    expect(message).toContain("(page pixel 40, 1100)");
    // 8px theme padding plus 13 rows of 80px puts y 1100 in the fourteenth row.
    expect(selectorIn(message)).toBe('"p:nth-of-type(14)"');
    expect(message).toContain('"Row 13"');
    const pins = await drawnPins(
      () => container.querySelector("iframe"),
      (list) => list.length === 1,
    );
    expect(pins[0]).toMatchObject({ left: 40, top: 1100 });
  });

  it("builds selectors that pass the strict check for nested pages", async () => {
    using _state = freshState();
    const deep =
      "<div>".repeat(8) + '<b style="display:block;height:40px">deep</b>' + "</div>".repeat(8);
    const longTag = "x-" + "a".repeat(40);
    const { screen, container } = await openRender(
      "nested-1",
      "Nested",
      `<!doctype html><html><body style="margin:0"><div id="app"><section><ul style="margin:0;padding:0"><li style="height:40px">one</li><li><span style="display:block;height:40px">two</span></li></ul></section></div>${deep}<div id="9bad"><i style="display:block;height:40px">odd id</i></div><${longTag} style="display:block"><em style="display:block;height:40px">in a long custom tag</em></${longTag}><${longTag} style="display:block;height:40px">long tag itself</${longTag}></body></html>`,
    );
    await using _screen = screen;
    const y = (offset: number) => 8 + offset + 20;

    expect(selectorIn(await pinAt(container, 20, y(40)))).toBe(
      '"div#app > section:nth-of-type(1) > ul:nth-of-type(1) > li:nth-of-type(2) > span:nth-of-type(1)"',
    );
    // Six steps at most: the outer ones are left off.
    expect(selectorIn(await pinAt(container, 20, y(80)))).toBe(
      `"${[...Array.from({ length: 5 }, () => "div:nth-of-type(1)"), "b:nth-of-type(1)"].join(" > ")}"`,
    );
    // An id the check would refuse falls back to the element's position.
    expect(selectorIn(await pinAt(container, 20, y(120)))).toBe(
      '"div:nth-of-type(3) > i:nth-of-type(1)"',
    );
    // A tag too long for the check ends the path above it, and the selector still goes out.
    expect(selectorIn(await pinAt(container, 20, y(160)))).toBe('"em:nth-of-type(1)"');
    // On the long tag itself there is no selector, only the spot and the text.
    const onLongTag = await pinAt(container, 20, y(200));
    expect(selectorIn(onLongTag)).toBeUndefined();
    expect(onLongTag).toContain('"long tag itself"');
  });

  it("keeps the pins on a page that rerenders itself", async () => {
    using _state = freshState();
    const { screen, container } = await openRender(
      "live-1",
      "Live",
      `<!doctype html><html><body style="margin:0"><script>window.renders=0;function draw(){var n=++window.renders;document.body.innerHTML='<button id="count" style="height:40px">Count '+n+'</button><p style="margin:0;height:'+(200+n*10)+'px">grows</p>';}draw();setInterval(draw,50);</script>${REPORT_PINS}</body></html>`,
    );
    await using _screen = screen;
    const message = await pinAt(container, 20, 8 + 20);
    expect(selectorIn(message)).toBe('"button#count"');
    // Once the page has replaced its body several more times, the pin is still where the reader
    // put it, though the page grew under it.
    const frame = () => container.querySelector("iframe");
    let pinnedAt = 0;
    await drawnPins(frame, (list, renders) => {
      pinnedAt = renders;
      return list.length > 0;
    });
    const pins = await drawnPins(frame, (_list, renders) => renders >= pinnedAt + 5);
    expect(pins).toEqual([{ state: "pending", left: 20, top: 28 }]);
  });

  it("falls back to a pixel region when the page does not answer", async () => {
    using _state = freshState();
    const { screen, container, frame } = await openRender(
      "silent-1",
      "Silent",
      `<!doctype html><html><body><p style="height:300px">quiet</p><script>addEventListener("message",function(e){if(e.data&&e.data.method==="t3/pin-probe")setTimeout(function(){document.open();document.write('<p style="height:300px">replaced</p>');document.close();});})</script></body></html>`,
    );
    await using _screen = screen;
    // After the first probe the page calls document.open, which drops the pin script's listener.
    await untilSilent(frame);
    const message = await pinAt(container, 450, 298);
    expect(selectorIn(message)).toBeUndefined();
    expect(message).toContain("Spot: 50% across, 50% down the visible part of the page.");
    expect(message).toContain(
      "Region: x 360, y 239, 180×119 px of the visible 900×596 px frame (the page did not say what is there).",
    );
    expect(useArtifactViewerStore.getState().pins[0]?.hostDrawn).toBe(true);
    await expect.element(page.getByLabelText("Fix this")).toBeInTheDocument();
  });

  it("answers with the spot when the page breaks elementFromPoint", async () => {
    using _state = freshState();
    const { screen, container } = await openRender(
      "broken-1",
      "Broken",
      `<!doctype html><html><body style="margin:0"><p style="height:300px">x</p><script>document.elementFromPoint=function(){throw new Error("no")};</script></body></html>`,
    );
    await using _screen = screen;
    const message = await pinAt(container, 100, 50);
    expect(message).toContain("(page pixel 100, 50)");
    expect(selectorIn(message)).toBeUndefined();
    expect(useArtifactViewerStore.getState().pins[0]?.hostDrawn).toBe(false);
  });

  it("pins a saved HTML artifact and resolves on its next version", async () => {
    using _state = freshState();
    saved.content = `<!doctype html><html><body style="margin:0"><nav style="height:50px">Nav</nav><main><h2 id="price" style="margin:0;height:60px">$10</h2></main>${REPORT_PINS}</body></html>`;
    const container = document.createElement("div");
    container.style.cssText = "position:relative;width:900px;height:640px";
    useArtifactViewerStore.setState({
      itemByThreadKey: {
        [scopedThreadKey(threadRef)]: {
          kind: "artifact",
          threadRef,
          projectId: "project",
          artifactId: "plan",
          title: "Plan",
          type: "html",
        },
      },
      pins: [],
    });
    await using screen = await render(<Pane />, { container });
    await frameIn(container);
    const message = await pinAt(container, 30, 70, "Make the price bold");
    expect(message).toContain('Comment pinned on HTML "Plan" (VZN artifact id "plan"):');
    expect(selectorIn(message)).toBe('"h2#price"');
    expect(message).toContain("(page pixel 30, 70)");
    const frame = () => container.querySelector("iframe");
    await drawnPins(frame, (list) => list.length === 1);

    // The agent saves version 2; the pane's poll reads it and the page reloads in place.
    const before = frame();
    saved.content = saved.content.replace("$10", "<b>$10</b>");
    saved.version = 2;
    await vi.waitFor(
      () =>
        expect(useArtifactViewerStore.getState().pins.map((pin) => pin.state)).toEqual([
          "resolved",
        ]),
      { timeout: 6_000 },
    );
    await vi.waitFor(() => expect(frame()).not.toBe(before));
    expect(container.querySelector("[data-artifact-version]")?.textContent).toBe("v2 of 2");
    const pins = await drawnPins(frame, (list) => list[0]?.state === "resolved");
    expect(pins).toEqual([{ state: "resolved", left: 30, top: 70 }]);
    void screen;
  });

  it("draws the fallback pin over a saved artifact whose page does not answer", async () => {
    using _state = freshState();
    saved.content = `<!doctype html><html><body><p>quiet</p><script>addEventListener("message",function(e){if(e.data&&e.data.method==="t3/pin-probe")setTimeout(function(){document.open();document.write("<p>replaced</p>");document.close();});})</script></body></html>`;
    const container = document.createElement("div");
    container.style.cssText = "position:relative;width:900px;height:640px";
    useArtifactViewerStore.setState({
      itemByThreadKey: {
        [scopedThreadKey(threadRef)]: {
          kind: "artifact",
          threadRef,
          projectId: "project",
          artifactId: "plan",
          title: "Plan",
          type: "html",
        },
      },
      pins: [],
    });
    await using _screen = await render(<Pane />, { container });
    await untilSilent(await frameIn(container));
    const message = await pinAt(container, 100, 100, "Quiet page");
    expect(message).toContain("down the visible part of the page.");
    expect(message).toMatch(/Region: x \d+, y \d+, \d+×\d+ px of the visible \d+×\d+ px frame/);
    const pin = container.querySelector<HTMLElement>('[data-artifact-pin="pending"]');
    expect(pin?.getAttribute("aria-label")).toBe("Quiet page");
    // Drawn where the reader clicked, over the page rather than the bars above it.
    const frameRect = container.querySelector("iframe")?.getBoundingClientRect();
    const pinRect = pin?.getBoundingClientRect();
    expect(Math.round((pinRect?.left ?? 0) - (frameRect?.left ?? 0))).toBe(100);
    expect(Math.round((pinRect?.bottom ?? 0) - (frameRect?.top ?? 0))).toBe(100);
  });
});
