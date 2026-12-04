import "~/index.css";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { ReviewButton } from "./VznApprovals";

it("offers only to open the chat of a waiting task, never to approve unseen", async () => {
  const thread = {
    environmentId: EnvironmentId.make("env"),
    id: ThreadId.make("thread"),
  } as EnvironmentThreadShell;
  await using screen = await render(<ReviewButton thread={thread} />, { router: "/agents" });
  await expect.element(screen.getByRole("button", { name: "Review" })).toBeVisible();
  expect(screen.container.querySelectorAll("button")).toHaveLength(1);
});
