import "~/index.css";
import { EnvironmentId, ThreadId, type SpaceThreadUpdate } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { VznLiveStatusCard } from "./VznLiveStatusCard";
import { VznSpaceUpdateCard } from "./VznSpaceUpdateCard";

const shell = (id: string, title: string, more: object = {}) => ({
  id,
  title,
  environmentId: "env",
  projectId: "space",
  lineage: { parentThreadId: null },
  source: { tags: [] },
  runtime: { status: "running", lastError: null },
  pullRequests: [],
  ...more,
});
const world = vi.hoisted(() => ({ shells: [] as Array<{ readonly id: string }> }));
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useQuietThreadShells: () => world.shells,
  useQuietThreadShell: (ref: { readonly threadId: string } | null) =>
    world.shells.find((candidate) => candidate.id === ref?.threadId) ?? null,
}));

const threads: ReadonlyArray<SpaceThreadUpdate> = [
  {
    threadId: ThreadId.make("done"),
    title: "Fix the login redirect",
    state: "done",
    detail: "Opened PR #12, tests pass",
  },
  {
    threadId: ThreadId.make("asks"),
    title: "Pick a logo direction",
    state: "needs_you",
    detail: "Asked a question",
  },
  { threadId: ThreadId.make("busy"), title: "Write the setup docs", state: "working" },
];

const ctx = {
  threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("orchestrator")),
  activeThreadEnvironmentId: EnvironmentId.make("env"),
  timestampFormat: "locale",
} as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
const lead = shell("orchestrator", "VZN", { source: { tags: ["vzn:coordinator"] } });

it("shows a Space update as a live status card and opens a thread beside the chat", async () => {
  world.shells = [lead];
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznSpaceUpdateCard threads={threads} />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const text = document.querySelector("[data-live-status]")?.textContent ?? "";
  expect(text).toContain("3 threads");
  expect(text).toContain("One thread needs you.");
  expect(text.indexOf("Still working")).toBeLessThan(text.indexOf("Waiting for you"));
  expect(text.indexOf("Waiting for you")).toBeLessThan(text.indexOf("Parked"));
  expect(text).toContain("Opened PR #12, tests pass");

  await screen.getByRole("button", { name: "Open thread: Fix the login redirect" }).click();
  const panel = JSON.stringify(useRightPanelStore.getState());
  expect(panel).toContain("done");
});

it("shows each thread's state now, and never links or names a thread that doesn't exist", async () => {
  world.shells = [
    lead,
    shell("bob", "Build the filters", { runtime: { status: "completed", lastError: null } }),
    shell("elsewhere", "Another project's thread", { projectId: "other" }),
  ];
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div style={{ width: 300 }} data-testid="chat">
        <VznLiveStatusCard
          summary={`Two things moved: ${"x".repeat(80)}`}
          entries={[
            { threadId: "bob", section: "working", note: "Tests pass" },
            { threadId: "made-up", section: "working", note: "Professor: plan for faster checks" },
            { threadId: "elsewhere", section: "parked" },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const row = (id: string) =>
    document.querySelector<HTMLElement>(`[data-live-status-row="${id}"]`)?.textContent;
  expect(row("bob")).toBe("Build the filtersTests passIn reviewOpen thread");
  expect(row("made-up")).toBe("Professor: plan for faster checks");
  expect(row("elsewhere")).toBe("Thread");
  expect(screen.getByRole("button").elements()).toHaveLength(1);
  const chat = document.querySelector<HTMLElement>('[data-testid="chat"]');
  expect(chat?.scrollWidth).toBe(chat?.clientWidth);
});
