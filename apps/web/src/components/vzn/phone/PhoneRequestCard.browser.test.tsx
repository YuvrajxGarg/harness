import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { approvalRevision } from "@t3tools/shared/approvalRevision";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  pending: null as unknown,
  requests: null as unknown,
  phase: "connected",
  mayAnswer: true,
}));

vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => state.mayAnswer }));
vi.mock("../../../state/environments", () => ({
  useEnvironment: () => ({ connection: { phase: state.phase } }),
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../../state/threads", async () => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    environmentThreadDetails: { pendingRequestsAtom: () => state.pending },
    threadEnvironment: { respondToApproval: {} },
    useEnvironmentThread: () => ({
      status: "live",
      data: Option.some({
        runtimeRequests: useAtomValue(state.requests as Atom.Atom<ReadonlyArray<unknown>>),
      }),
    }),
  };
});

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { PhoneRequestCard } from "./PhoneRequestCard";
import { RequestLinkNotice } from "./RequestLinkNotice";

type Request = {
  readonly id: string;
  readonly status: string;
  readonly kind: string;
  readonly decision?: string;
};

const pendingAtom = Atom.make<PendingThreadRequests | null>(null).pipe(Atom.keepAlive);
const requestsAtom = Atom.make<ReadonlyArray<Request>>([]).pipe(Atom.keepAlive);

const approval = (
  id: string,
  detail?: string,
  extra: Partial<ThreadPendingApproval> = {},
): ThreadPendingApproval => ({
  requestId: RuntimeRequestId.make(id),
  requestKind: "command",
  createdAt: "2026-12-03T23:40:00.000Z",
  ...(detail === undefined ? {} : { detail, detailIsComplete: true as const }),
  responseCapability: "live",
  ...extra,
});

const show = (approvals: ReadonlyArray<ThreadPendingApproval>, requests: ReadonlyArray<Request>) =>
  act(() => {
    appAtomRegistry.set(pendingAtom, { approvals, userInputs: [] });
    appAtomRegistry.set(requestsAtom, requests);
  });

const thread = {
  environmentId: EnvironmentId.make("env"),
  id: ThreadId.make("thread"),
  title: "[Bob] Fix the sign-in retry",
  worktreePath: "/Users/me/Code/shop",
  hasPendingApprovals: true,
  hasPendingUserInput: false,
} as EnvironmentThreadShell;

const onDone = vi.fn();
const card = (shell = thread) => (
  <RegistryContext value={appAtomRegistry}>
    <PhoneRequestCard
      thread={shell}
      agent={undefined}
      project={{ title: "Shop app", workspaceRoot: "/Users/me/Code/shop" }}
      avatar={null}
      onDone={onDone}
    />
  </RegistryContext>
);

const setup = async () => {
  await page.viewport(390, 844);
  state.pending = pendingAtom;
  state.requests = requestsAtom;
  state.phase = "connected";
  state.mayAnswer = true;
  state.respond.mockReset();
  state.respond.mockResolvedValue(AsyncResult.success(undefined));
  onDone.mockReset();
};

it("shows the command, the reason and the folder before Approve, and answers what it shows", async () => {
  await setup();
  const request = approval("one", "pnpm db:update --env test", {
    reason: "The sign-in fix needs a new column.",
  });
  await show([request], [{ id: "one", status: "pending", kind: "command" }]);
  await using screen = await render(card());
  await expect.element(screen.getByText("pnpm db:update --env test")).toBeVisible();
  await expect.element(screen.getByText("The sign-in fix needs a new column.")).toBeVisible();
  await expect.element(screen.getByText("/Users/me/Code/shop")).toBeVisible();
  await screen.getByRole("button", { name: "Approve once" }).click();
  expect(state.respond).toHaveBeenCalledExactlyOnceWith({
    environmentId: "env",
    input: {
      threadId: "thread",
      requestId: "one",
      decision: "accept",
      shownRevision: approvalRevision(request),
    },
  });
  await expect.element(screen.getByText("You approved this once.")).toBeVisible();
});

it("keeps Approve off until all of a long command is on screen", async () => {
  await setup();
  const lines = Array.from({ length: 40 }, (_, index) => `echo step ${index}`);
  await show([approval("one", [...lines, "rm -rf important"].join("\n"))], []);
  await using screen = await render(card());
  const approve = screen.getByRole("button", { name: "Approve once" });
  await expect.element(approve).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
  await screen.getByRole("button", { name: "Show all of it to approve" }).click();
  await expect.element(approve).toBeEnabled();
  const text = screen.container.querySelector("[data-phone-request-text]")!;
  expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight + 1);
  expect(text.textContent).toContain("rm -rf important");
});

it.each([
  ["no details", undefined],
  ["more text than it can show in full", `echo ${"x".repeat(100_001)}`],
])("offers no Approve for %s", async (_name, detail) => {
  await setup();
  await show([approval("one", detail)], []);
  await using screen = await render(card());
  await expect.element(screen.getByRole("button", { name: "Open chat" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Approve once" }))
    .not.toBeInTheDocument();
});

it("never turns Approve into an answer to the next request", async () => {
  await setup();
  const next = approval("two", "rm -rf /");
  await show([approval("one", "ls")], [{ id: "one", status: "pending", kind: "command" }]);
  await using screen = await render(card());
  await expect.element(screen.getByRole("button", { name: "Approve once" })).toBeVisible();
  await show(
    [next],
    [
      { id: "one", status: "resolved", kind: "command", decision: "accept" },
      { id: "two", status: "pending", kind: "command" },
    ],
  );
  await expect
    .element(screen.getByText("This was already approved somewhere else.", { exact: false }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Approve once" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Show the next request" }).click();
  await expect.element(screen.getByText("rm -rf /")).toBeVisible();
  await screen.getByRole("button", { name: "Approve once" }).click();
  expect(state.respond.mock.lastCall?.[0].input).toMatchObject({
    requestId: "two",
    shownRevision: approvalRevision(next),
  });
});

it("says the request changed when the same request now asks for something else", async () => {
  await setup();
  const requests = [{ id: "one", status: "pending", kind: "command" }];
  await show([approval("one", "ls")], requests);
  await using screen = await render(card());
  await expect.element(screen.getByText("ls", { exact: true })).toBeVisible();
  await show([approval("one", "rm -rf /")], requests);
  await expect
    .element(screen.getByText("This request changed after you saw it.", { exact: false }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Approve once" }))
    .not.toBeInTheDocument();
});

it.each([
  ["approved", { status: "resolved", decision: "accept" }, "This was already approved"],
  ["denied", { status: "resolved", decision: "decline" }, "This was already denied"],
  ["expired", { status: "expired" }, "This request expired"],
])("says a request was %s elsewhere", async (_name, end, text) => {
  await setup();
  await show([approval("one", "ls")], [{ id: "one", status: "pending", kind: "command" }]);
  await using screen = await render(card());
  await expect.element(screen.getByRole("button", { name: "Approve once" })).toBeVisible();
  await show([], [{ id: "one", kind: "command", ...end }]);
  await screen.rerender(card({ ...thread, hasPendingApprovals: false }));
  await expect.element(screen.getByText(text, { exact: false })).toBeVisible();
  await screen.getByRole("button", { name: "OK" }).click();
  expect(onDone).toHaveBeenCalledOnce();
});

it("takes no answer while offline", async () => {
  await setup();
  state.phase = "reconnecting";
  await show([approval("one", "ls")], []);
  await using screen = await render(card());
  await expect.element(screen.getByText("You are offline", { exact: false })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Approve once" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
});

it("shows why an answer was not used", async () => {
  await setup();
  state.respond.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(new Error("This request expired, so your answer was not used.")),
    ),
  );
  await show([approval("one", "ls")], []);
  await using screen = await render(card());
  await screen.getByRole("button", { name: "Approve once" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This request expired, so your answer was not used.");
});

it("offers no answer to a session that may not give one", async () => {
  await setup();
  state.mayAnswer = false;
  await show([approval("one", "ls")], []);
  await using screen = await render(card());
  await expect.element(screen.getByRole("button", { name: "Approve once" })).toBeDisabled();
});

it("tells someone who opens an old alert that the request is over", async () => {
  await setup();
  await show([], [{ id: "one", status: "resolved", kind: "command", decision: "accept" }]);
  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <RequestLinkNotice environmentId={thread.environmentId} />
    </RegistryContext>,
    { router: "/env/thread?request=one&requestThread=thread" },
  );
  await expect
    .element(screen.getByText("This was already approved", { exact: false }))
    .toBeVisible();
  await show([], [{ id: "one", status: "pending", kind: "command" }]);
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
});

it("offers no Approve when the computer gave only a summary", async () => {
  await setup();
  const { detailIsComplete: _, ...summary } = approval("one", "Claude wants to edit app.ts");
  await show([summary], []);
  await using screen = await render(card());
  await expect.element(screen.getByText("This is only a summary", { exact: false })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open chat" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Approve once" }))
    .not.toBeInTheDocument();
});

const hooks = (command: string) =>
  approval("one", "Run push hooks?", {
    requestKind: "mcp-elicitation",
    pushHooks: { branch: "main", files: [], commands: [{ name: "lint", command }] },
  });

it("shows a push hook as it runs, naming characters a screen would not draw", async () => {
  await setup();
  await show([hooks("pnpm lint\n  && \u202eevil")], []);
  await using screen = await render(card());
  const codes = () => [...screen.container.querySelectorAll("code")];
  await expect
    .poll(() => codes().some((code) => code.textContent.includes("pnpm lint\n  && ")))
    .toBe(true);
  const code = codes().find((element) => element.textContent.includes("evil"))!;
  expect(code.textContent).not.toContain("\u202e");
  expect(getComputedStyle(code).whiteSpace).toContain("pre-wrap");
  await expect.element(screen.getByRole("button", { name: "Approve once" })).toBeEnabled();
});

it("keeps Approve off until all of a long push hook is on screen", async () => {
  await setup();
  const lines = Array.from({ length: 40 }, (_, index) => `echo step ${index}`);
  await show([hooks([...lines, "rm -rf important"].join("\n"))], []);
  await using screen = await render(card());
  const approve = screen.getByRole("button", { name: "Approve once" });
  // Deny has the same pause after the card appears but needs no scrolling.
  await expect.element(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
  await expect.element(approve).toBeDisabled();
  await screen.getByRole("button", { name: "Show all of it to approve" }).click();
  await expect.element(approve).toBeEnabled();
});

it("ignores taps just after the card appears or moves", async () => {
  await setup();
  await show([approval("one", "ls")], []);
  await using screen = await render(card());
  const find = () =>
    [...screen.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Approve once",
    )!;
  await expect.poll(find).toBeTruthy();
  find().click();
  expect(state.respond).not.toHaveBeenCalled();
  await expect.poll(() => find().disabled, { timeout: 3_000 }).toBe(false);
  // Moved between two looks: the tap itself must notice.
  screen.container.style.paddingTop = "80px";
  await act(() => find().click());
  expect(state.respond).not.toHaveBeenCalled();
  await expect.poll(() => find().disabled).toBe(true);
  await expect.poll(() => find().disabled, { timeout: 3_000 }).toBe(false);
  await act(() => find().click());
  expect(state.respond).toHaveBeenCalledOnce();
});
