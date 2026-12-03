import "~/index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import {
  type ArtifactViewerItem,
  artifactViewerItemKey,
  selectOpenArtifact,
  useArtifactViewerStore,
} from "../../artifactViewerStore";
import { ListCutShort, SpaceArtifactRows, SpaceArtifactsStrip } from "./SpaceArtifactsStrip";
import { mergeSpaceOutputs, type SpaceOutput } from "./spaceOutputs";

const environmentId = EnvironmentId.make("env");
const host = scopeThreadRef(environmentId, ThreadId.make("host"));
const worker = scopeThreadRef(environmentId, ThreadId.make("worker"));

const saved: ArtifactViewerItem = {
  kind: "artifact",
  threadRef: host,
  projectId: "project",
  artifactId: "plan",
  title: "Launch plan",
  type: "markdown",
  createdAt: "2026-12-01T10:00:00.000Z",
};
// An image a thread showed: never saved with the artifact tool, so only the session knows it.
const image: ArtifactViewerItem = {
  kind: "image",
  threadRef: worker,
  path: "/repo/choice-resolved-dark.png",
  name: "choice-resolved-dark.png",
  createdAt: "2026-12-02T10:00:00.000Z",
};

function spaceOutputs(): ReadonlyArray<SpaceOutput> {
  return mergeSpaceOutputs({
    artifacts: [
      {
        key: artifactViewerItemKey(saved),
        item: saved,
        at: Date.parse("2026-12-01T10:00:00.000Z"),
        threadId: "host",
      },
    ],
    recent: [{ key: artifactViewerItemKey(image), item: image, seenAt: 1 }],
    pinned: [],
    threadIds: new Set(["host", "worker"]),
  });
}

it("lists the same outputs, newest first, in the Threads strip and the Context list", async () => {
  useArtifactViewerStore.setState({ itemByThreadKey: {}, recent: [], pinned: [], viewed: [] });
  const outputs = spaceOutputs();
  await using screen = await render(
    <div className="grid w-80 gap-4 p-2">
      <div data-testid="strip">
        <SpaceArtifactsStrip outputs={outputs} />
      </div>
      <div data-testid="context">
        <SpaceArtifactRows outputs={outputs} limit={8} />
      </div>
    </div>,
  );
  await screen.getByRole("button", { name: "View all" }).click();

  const names = (selector: string) =>
    [...document.querySelectorAll(`[data-testid="${selector}"] button[aria-label^="Open "]`)].map(
      (button) => button.getAttribute("aria-label"),
    );
  expect(names("context")).toHaveLength(outputs.length);
  expect(names("strip")).toEqual(names("context"));
  expect(names("context")).toEqual(["Open choice-resolved-dark.png", "Open Launch plan"]);

  await screen
    .getByTestId("context")
    .getByRole("button", { name: "Open choice-resolved-dark.png" })
    .click();
  expect(selectOpenArtifact(useArtifactViewerStore.getState(), image.threadRef)).toEqual(image);
});

it("says when a limit left a list short", async () => {
  await using screen = await render(<ListCutShort />);
  await expect.element(screen.getByText(/^List cut short/)).toBeVisible();
});
