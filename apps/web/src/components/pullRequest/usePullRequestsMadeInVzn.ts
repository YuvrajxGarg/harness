import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  PullRequestListState,
  PullRequestThreadListInput,
  PullRequestThreadListResult,
} from "@t3tools/contracts";
import { visibleLinkedThreads } from "@t3tools/client-runtime/state/threads";
import { AsyncResult, Atom } from "effect/reactivity";
import type * as Cause from "effect/Cause";
import { useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useAnyEnvironmentHiding, useHiddenThreadKeys, useThreadRefs } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";

type MadeEntry = PullRequestThreadListResult["entries"][number];

export interface PullRequestMadeInVzn extends MadeEntry {
  readonly environmentId: EnvironmentId;
}

interface ThreadListTarget {
  readonly environmentId: EnvironmentId;
  readonly input: PullRequestThreadListInput;
}

/** Each server's loaded pages. A page starts where the one before it ends, so a refresh skips none. */
export function pullRequestThreadListPages(
  environmentIds: ReadonlyArray<EnvironmentId>,
  input: Pick<PullRequestThreadListInput, "state" | "query">,
  pageCount: number,
  read: (target: ThreadListTarget) => AsyncResult.AsyncResult<PullRequestThreadListResult, unknown>,
) {
  const targets: Array<ThreadListTarget> = [];
  const pages: Array<{ environmentId: EnvironmentId; result: PullRequestThreadListResult }> = [];
  const failures: Array<{ environmentId: EnvironmentId; cause: Cause.Cause<unknown> }> = [];
  let pending = false;
  let more = false;
  for (const environmentId of environmentIds) {
    let cursor: string | null = null;
    for (let page = 0; page < pageCount; page++) {
      const target: ThreadListTarget = {
        environmentId,
        input: cursor === null ? input : { ...input, cursor },
      };
      targets.push(target);
      const answer = read(target);
      pending ||= answer.waiting || answer._tag === "Initial";
      if (answer._tag === "Failure") failures.push({ environmentId, cause: answer.cause });
      const result: PullRequestThreadListResult | null = AsyncResult.getOrElse(answer, () => null);
      if (result === null) break;
      pages.push({ environmentId, result });
      cursor = result.nextCursor;
      if (cursor === null) break;
      if (page === pageCount - 1) more = true;
    }
  }
  return { targets, pages, failures, pending, more };
}

interface PagesQuestion {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly input: Pick<PullRequestThreadListInput, "state" | "query">;
  readonly pageCount: number;
}

// Keyed by value: the caller's environment list is a new array on every render.
const pagesAtom = Atom.family((key: string) => {
  const { environmentIds, input, pageCount } = JSON.parse(key) as PagesQuestion;
  return Atom.make((get) =>
    pullRequestThreadListPages(environmentIds, input, pageCount, (target) =>
      get(pullRequestEnvironment.threadList(target)),
    ),
  );
});

/** The pull requests threads made or linked, read only while `state` is set. */
export function usePullRequestsMadeInVzn(
  environmentIds: ReadonlyArray<EnvironmentId>,
  state: PullRequestListState | undefined,
  query: string,
) {
  const question = {
    environmentIds: state === undefined ? [] : environmentIds,
    input: { state: state ?? "all", ...(query ? { query } : {}) },
  };
  const key = JSON.stringify(question);
  const [loaded, setLoaded] = useState({ key, pageCount: 1 });
  const pageCount = loaded.key === key ? loaded.pageCount : 1;
  const { targets, pages, failures, pending, more } = useAtomValue(
    pagesAtom(JSON.stringify({ ...question, pageCount } satisfies PagesQuestion)),
  );
  const threadRefs = useThreadRefs();
  const hiddenKeys = useHiddenThreadKeys();
  const hidingAnywhere = useAnyEnvironmentHiding();
  const entries = pages.flatMap(({ environmentId, result }) =>
    result.entries.flatMap((entry): ReadonlyArray<PullRequestMadeInVzn> => {
      const threads = visibleLinkedThreads(
        entry.threads,
        environmentId,
        threadRefs.filter((ref) => ref.environmentId === environmentId),
        hiddenKeys,
        hidingAnywhere,
      );
      return threads.length === 0 ? [] : [{ ...entry, threads, environmentId }];
    }),
  );
  return {
    entries,
    unreadable: pages.reduce((count, { result }) => count + result.unreadable, 0),
    failed: pages.reduce((count, { result }) => count + result.failed, 0),
    failedDetail: pages.find(({ result }) => result.failedDetail !== null)?.result.failedDetail,
    failures,
    pending,
    more,
    loadMore: () => setLoaded({ key, pageCount: pageCount + 1 }),
    refresh: () => {
      for (const target of targets) {
        appAtomRegistry.refresh(pullRequestEnvironment.threadList(target));
      }
    },
  };
}
