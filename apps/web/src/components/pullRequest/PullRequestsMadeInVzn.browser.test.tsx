import {
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  SourceControlProviderKind,
  ThreadId,
} from "@t3tools/contracts";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { PullRequestsMadeInVzn } from "./PullRequestsMadeInVzn";
import type { PullRequestMadeInVzn } from "./usePullRequestsMadeInVzn";

import "~/index.css";

const environmentId = EnvironmentId.make("environment");

const merged: PullRequestMadeInVzn = {
  environmentId,
  host: "github.com",
  summary: {
    provider: SourceControlProviderKind.make("github"),
    projectId: ProjectId.make("project"),
    repository: "acme/web",
    number: 42,
    title: "Fix the list",
    url: "https://github.com/acme/web/pull/42",
    state: "merged",
    headBranch: "fix",
    baseBranch: "main",
    updatedAt: IsoDateTime.make("2026-09-02T00:00:00.000Z"),
  },
  threads: [
    {
      id: ThreadId.make("live"),
      projectId: ProjectId.make("project"),
      title: "Live",
      archivedAt: null,
    },
    {
      id: ThreadId.make("old"),
      projectId: ProjectId.make("project"),
      title: "Old",
      archivedAt: IsoDateTime.make("2026-09-03T00:00:00.000Z"),
    },
  ],
};

type List = Parameters<typeof PullRequestsMadeInVzn>[0]["list"];

function setup(overrides: Partial<List>) {
  const refresh = vi.fn();
  const onSelect = vi.fn();
  const list: List = {
    entries: [],
    unreadable: 0,
    failed: 0,
    failedDetail: undefined,
    failures: [],
    pending: false,
    more: false,
    loadMore: vi.fn(),
    refresh,
    ...overrides,
  };
  return {
    refresh,
    onSelect,
    ui: (
      <PullRequestsMadeInVzn
        list={list}
        environmentLabels={null}
        outdatedServers={[]}
        filtered={false}
        selected={null}
        onSelect={onSelect}
      />
    ),
  };
}

it("opens a loaded pull request and links each of its threads", async () => {
  const { ui, onSelect } = setup({ entries: [merged] });
  await using screen = await render(ui);
  await userEvent.click(screen.getByRole("button", { name: /#42/ }));
  expect(onSelect).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId, repository: "acme/web", number: 42 }),
  );
  await expect
    .element(screen.getByRole("link", { name: "Open thread Live" }))
    .toHaveAttribute("href", "/environment/live");
  await expect
    .element(screen.getByRole("link", { name: "Find archived thread Old" }))
    .toHaveAttribute("href", "/settings/archived");
  expect(screen.getByRole("button", { name: "Retry" }).query()).toBeNull();
});

it("says there are none only when every read answered", async () => {
  const none = setup({});
  await using screen = await render(none.ui);
  await expect.element(screen.getByText("No pull requests made in VZN yet")).toBeVisible();

  const denied = setup({ unreadable: 2 });
  await screen.rerender(denied.ui);
  await expect.element(screen.getByText(/2 pull requests are not shown/)).toBeVisible();
  expect(screen.getByText("No pull requests made in VZN yet").query()).toBeNull();
});

it("says the host failed and retries, keeping rows that loaded", async () => {
  const down = setup({ failed: 25, failedDetail: "GitHub is rate limited." });
  await using screen = await render(down.ui);
  await expect.element(screen.getByText("GitHub is rate limited.")).toBeVisible();
  expect(screen.getByText("No pull requests made in VZN yet").query()).toBeNull();
  expect(screen.getByText(/signed-in account/).query()).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(down.refresh).toHaveBeenCalledOnce();

  const partial = setup({
    entries: [merged],
    failed: 1,
    failedDetail: "GitHub is rate limited.",
  });
  await screen.rerender(partial.ui);
  await expect.element(screen.getByText("Fix the list")).toBeVisible();
  await expect.element(screen.getByText(/1 pull request could not be loaded/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(partial.refresh).toHaveBeenCalledOnce();
});
