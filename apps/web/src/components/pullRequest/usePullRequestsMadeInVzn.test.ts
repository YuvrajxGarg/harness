import { EnvironmentId, type PullRequestThreadListResult } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { pullRequestThreadListPages } from "./usePullRequestsMadeInVzn";

it("starts each page where the one before it ends and asks for no page past the last", () => {
  const long = EnvironmentId.make("long");
  const short = EnvironmentId.make("short");
  const page = (nextCursor: string | null): PullRequestThreadListResult => ({
    entries: [],
    unreadable: 0,
    failed: 0,
    failedDetail: null,
    nextCursor,
  });
  const read = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly cursor?: string | undefined };
  }) =>
    AsyncResult.success(
      environmentId === short
        ? page(null)
        : page(input.cursor === undefined ? "a" : input.cursor === "a" ? "b" : null),
    );
  const pages = (count: number) =>
    pullRequestThreadListPages([long, short], { state: "all" }, count, read);

  expect(pages(1).more).toBe(true);
  const all = pages(5);
  expect(
    all.targets.map(({ environmentId, input }) => [environmentId, input.cursor ?? null]),
  ).toEqual([
    [long, null],
    [long, "a"],
    [long, "b"],
    [short, null],
  ]);
  expect(all.more).toBe(false);
});
