import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  type ArtifactPin,
  type ArtifactViewerItem,
  artifactViewerBadge,
  artifactPageResource,
  artifactViewerItemKey,
  artifactViewerItemName,
  rememberRecentArtifact,
  resolvePins,
  selectOpenArtifact,
  useArtifactViewerStore,
} from "./artifactViewerStore";
import { mergeSpaceOutputs, reportOutput } from "./components/vzn/spaceOutputs";

const threadRef = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread-1"));
const render = (attachmentId: string, createdAt: string): ArtifactViewerItem => ({
  kind: "html-render",
  threadRef,
  htmlRender: { attachmentId, title: "Report", height: 400 },
  createdAt,
});
const image: ArtifactViewerItem = {
  kind: "image",
  threadRef,
  path: "/repo/out/before-after.png",
  name: "before-after.png",
};
const pin = (overrides: Partial<ArtifactPin>): ArtifactPin => ({
  id: "pin",
  itemKey: artifactViewerItemKey(image),
  x: 0.5,
  y: 0.5,
  comment: "Fix this",
  revision: "r1",
  state: "pending",
  hostDrawn: true,
  ...overrides,
});

describe("artifactViewerItemKey", () => {
  it("keeps one identity for every render of a page in a thread", () => {
    expect(artifactViewerItemKey(render("a", "1"))).toBe(artifactViewerItemKey(render("b", "2")));
    expect(artifactViewerItemKey(render("a", "1"))).not.toBe(artifactViewerItemKey(image));
  });
});

describe("a Space report page", () => {
  it("opens from the Space's folder, apart from a worktree's copy", () => {
    const { item } = reportOutput(
      { path: "reports/a.html", title: "a.html", updatedAt: "2026-12-01T00:00:00.000Z" },
      threadRef,
      "/space",
    );
    if (item.kind !== "page") throw new Error("expected a page");
    expect(artifactPageResource(item)).toEqual({
      _tag: "draft-workspace-file",
      cwd: "/space",
      path: "reports/a.html",
    });
    const copy = { ...item, root: undefined };
    expect(artifactPageResource(copy)).toMatchObject({ _tag: "workspace-file" });
    expect(artifactViewerItemKey(copy)).not.toBe(artifactViewerItemKey(item));
  });
});

describe("artifactViewerBadge", () => {
  it("names the file type", () => {
    expect(artifactViewerBadge(image)).toBe("PNG");
    expect(artifactViewerBadge({ ...image, path: "/a/photo.JPEG" })).toBe("JPG");
    expect(artifactViewerBadge({ ...image, path: "/a/noext" })).toBe("IMAGE");
    expect(artifactViewerBadge(render("a", "1"))).toBe("HTML");
    expect(
      artifactViewerBadge({
        kind: "artifact",
        threadRef,
        projectId: "p",
        artifactId: "a",
        title: "Doc",
        type: "markdown",
      }),
    ).toBe("MD");
  });
});

describe("resolvePins", () => {
  it("resolves pending pins once the file has another revision", () => {
    const pins = [pin({ id: "a" }), pin({ id: "b", itemKey: "other" })];
    expect(resolvePins(pins, artifactViewerItemKey(image), "r1")).toBe(pins);
    expect(resolvePins(pins, artifactViewerItemKey(image), null)).toBe(pins);
    const next = resolvePins(pins, artifactViewerItemKey(image), "r2");
    expect(next.map((entry) => entry.state)).toEqual(["resolved", "pending"]);
  });
});

describe("rememberRecentArtifact", () => {
  it("keeps one entry per item, newest first", () => {
    const first = rememberRecentArtifact([], render("a", "1"), 1);
    const withImage = rememberRecentArtifact(first, image, 2);
    expect(rememberRecentArtifact(withImage, image, 3)).toBe(withImage);
    const rerendered = rememberRecentArtifact(withImage, render("b", "2"), 4);
    expect(rerendered.map((entry) => entry.key)).toEqual([
      artifactViewerItemKey(render("b", "2")),
      artifactViewerItemKey(image),
    ]);
  });
});

describe("useArtifactViewerStore", () => {
  beforeEach(() => {
    useArtifactViewerStore.setState({ itemByThreadKey: {}, pins: [], recent: [], viewed: [] });
  });

  it("swaps the open page for its newer render and resolves its pins", () => {
    const store = useArtifactViewerStore.getState();
    store.open(threadRef, render("a", "2026-12-01T10:00:00Z"));
    store.addPin(pin({ itemKey: artifactViewerItemKey(render("a", "")), revision: "a" }));
    store.noteArtifact(render("b", "2026-12-01T10:05:00Z"));
    const open = selectOpenArtifact(useArtifactViewerStore.getState(), threadRef);
    expect(open?.kind === "html-render" && open.htmlRender.attachmentId).toBe("b");
    expect(useArtifactViewerStore.getState().pins[0]?.state).toBe("resolved");
  });

  it("does not go back to an older render the chat shows again", () => {
    const store = useArtifactViewerStore.getState();
    store.open(threadRef, render("b", "2026-12-01T10:05:00Z"));
    store.noteArtifact(render("a", "2026-12-01T10:00:00Z"));
    const open = selectOpenArtifact(useArtifactViewerStore.getState(), threadRef);
    expect(open?.kind === "html-render" && open.htmlRender.attachmentId).toBe("b");
  });

  it("keeps an open item in the chat it was opened in", () => {
    const otherThread = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread-2"));
    const store = useArtifactViewerStore.getState();
    store.open(threadRef, image);
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), otherThread)).toBeNull();
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), threadRef)).toBe(image);

    store.open(otherThread, render("a", "2026-12-01T10:00:00Z"));
    store.close(otherThread);
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), otherThread)).toBeNull();
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), threadRef)).toBe(image);
  });

  it("opens in the item's own chat when no chat is on screen", () => {
    useArtifactViewerStore.getState().open(null, image);
    expect(selectOpenArtifact(useArtifactViewerStore.getState(), threadRef)).toBe(image);
  });

  it("pins and unpins an item to the home strip", () => {
    useArtifactViewerStore.getState().togglePinned(image);
    expect(useArtifactViewerStore.getState().pinned.map((entry) => entry.key)).toEqual([
      artifactViewerItemKey(image),
    ]);
    useArtifactViewerStore.getState().togglePinned(image);
    expect(useArtifactViewerStore.getState().pinned).toEqual([]);
  });
});

describe("mergeSpaceOutputs", () => {
  it("takes an old pin of a page in the Space's folder as the Space's own file", () => {
    const old = { kind: "page" as const, threadRef, path: "reports/a.html", name: "a.html" };
    const oldKey = artifactViewerItemKey(old);
    const pinned = [{ key: oldKey, item: old, seenAt: 5 }];
    const report = reportOutput(
      { path: "reports/a.html", title: "a.html", updatedAt: "1970-01-01T00:00:01.000Z" },
      threadRef,
      "/space",
    );
    const merge = (inFolder: ReadonlyArray<string>) =>
      mergeSpaceOutputs({
        artifacts: [],
        reports: [report],
        recent: [],
        pinned,
        threadIds: new Set(["thread-1"]),
        folder: { root: "/space", threadIds: new Set(inFolder) },
      });
    const outputs = merge(["thread-1"]);
    expect(outputs).toMatchObject([
      { key: report.key, item: { root: "/space" }, oldPinKey: oldKey },
    ]);
    // A thread in a worktree pinned its own copy, a different file.
    expect(merge([])).toHaveLength(2);

    // Opening it moves the pin, so the viewer can unpin it.
    useArtifactViewerStore.setState({ pinned });
    useArtifactViewerStore.getState().movePin(oldKey, outputs[0]!.item);
    expect(useArtifactViewerStore.getState().pinned.map((entry) => entry.key)).toEqual([
      report.key,
    ]);
    useArtifactViewerStore.getState().togglePinned(outputs[0]!.item);
    expect(useArtifactViewerStore.getState().pinned).toEqual([]);
  });

  it("lists the Space's outputs newest first, once each", () => {
    const outside = {
      ...image,
      threadRef: scopeThreadRef(threadRef.environmentId, ThreadId.make("x")),
    };
    const outputs = mergeSpaceOutputs({
      artifacts: [],
      recent: [
        { key: artifactViewerItemKey(image), item: image, seenAt: 10 },
        { key: artifactViewerItemKey(outside), item: outside, seenAt: 30 },
        {
          key: artifactViewerItemKey(render("a", "")),
          item: render("a", "1970-01-01T00:00:00.020Z"),
          seenAt: 5,
        },
      ],
      pinned: [{ key: artifactViewerItemKey(image), item: image, seenAt: 1 }],
      threadIds: new Set(["thread-1"]),
    });
    // The pinned image leads; the rest follow newest first.
    expect(outputs.map((output) => output.item.kind)).toEqual(["image", "html-render"]);
  });

  it("keeps a saved artifact's title when the chat only knows its id", () => {
    const saved = {
      kind: "artifact" as const,
      threadRef,
      projectId: "p",
      artifactId: "plan",
      title: "Plan",
      type: "markdown" as const,
    };
    const key = artifactViewerItemKey(saved);
    const outputs = mergeSpaceOutputs({
      artifacts: [{ key, item: saved, at: 5, threadId: "thread-1" }],
      recent: [{ key, item: { ...saved, title: "Artifact" }, seenAt: 10 }],
      pinned: [],
      threadIds: new Set(["thread-1"]),
    });
    expect(outputs.map((output) => output.item.kind === "artifact" && output.item.title)).toEqual([
      "Plan",
    ]);
    expect(outputs[0]?.at).toBe(10);
  });

  it("keeps the project's artifacts from any thread and lists each report file once", () => {
    const at = (seconds: number) => `1970-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;
    const report = (path: string, seconds: number) =>
      reportOutput({ path, title: path, updatedAt: at(seconds) }, threadRef, "/space");
    const archived = scopeThreadRef(threadRef.environmentId, ThreadId.make("archived"));
    const saved = {
      kind: "artifact" as const,
      threadRef: archived,
      projectId: "p",
      artifactId: "plan",
      title: "Plan",
      type: "markdown" as const,
    };
    const otherThread = scopeThreadRef(threadRef.environmentId, ThreadId.make("thread-2"));
    const pinnedPage = {
      kind: "page" as const,
      threadRef: otherThread,
      path: "reports/a.html",
      root: "/space",
      name: "a.html",
      createdAt: at(1),
    };
    const outputs = mergeSpaceOutputs({
      artifacts: [
        { key: artifactViewerItemKey(saved), item: saved, at: 5_000, threadId: "archived" },
      ],
      reports: [report("reports/b.md", 9), report("reports/a.html", 3)],
      recent: [],
      pinned: [{ key: artifactViewerItemKey(pinnedPage), item: pinnedPage, seenAt: 1 }],
      threadIds: new Set(["thread-1", "thread-2"]),
    });
    expect(outputs.map((output) => artifactViewerItemName(output.item))).toEqual([
      "reports/a.html",
      "reports/b.md",
      "Plan",
    ]);
    expect(outputs.map((output) => artifactViewerBadge(output.item))).toEqual(["HTML", "MD", "MD"]);
  });
});
