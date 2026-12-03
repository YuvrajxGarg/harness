import type { ActionsRun, ActionsThread } from "@t3tools/contracts";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import type { ProviderWorkflowRun } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { threadPullRequestKeyOf } from "../sourceControl/threadPullRequests.ts";

const MAX_THREADS_PER_RUN = 5;

/** Branches people share, where a thread on the same one says nothing about who started a run. */
const SHARED_BRANCHES = new Set(["main", "master", "dev", "develop", "development", "trunk"]);

export interface ActionsThreadRow {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface ActionsLinkRow extends ActionsThreadRow {
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly headSha: string | null;
}
export interface ActionsBranchRow extends ActionsThreadRow {
  readonly branch: string;
}
export interface ActionsThreadRows {
  readonly links: ReadonlyArray<ActionsLinkRow>;
  readonly branches: ReadonlyArray<ActionsBranchRow>;
}

export interface UnmatchedRun
  extends ProviderWorkflowRun, Pick<ActionsRun, "projectId" | "host" | "repository"> {
  /** The projects that are a checkout of the run's repository, so their branches are its own. */
  readonly ownProjectIds: ReadonlyArray<string>;
}

const toThread = (row: ActionsThreadRow, match: ActionsThread["match"]): ActionsThread => ({
  threadId: ThreadId.make(row.id),
  projectId: ProjectId.make(row.projectId),
  title: row.title,
  match,
});

/**
 * The threads VZN knows belong to a run. Every rule is an exact match; a run none of them covers
 * has no thread, since a wrong name is worse than none.
 */
export function matchActionsThreads(
  run: UnmatchedRun,
  rows: ActionsThreadRows,
): ReadonlyArray<ActionsThread> {
  const keyOf = (number: number) =>
    threadPullRequestKeyOf({ host: run.host, repository: run.repository, number });
  const numbers = new Set(
    // On a push, GitHub also lists every open pull request from the branch.
    run.event.startsWith("pull_request") ? run.pullRequests.map(keyOf) : [],
  );
  const matched = new Map<string, ActionsThread>();
  const add = (thread: ActionsThread) => {
    if (!matched.has(thread.threadId)) matched.set(thread.threadId, thread);
  };
  for (const row of rows.links) {
    const key = threadPullRequestKeyOf(row);
    if (key !== keyOf(row.number)) continue;
    if (numbers.has(key)) add(toThread(row, { kind: "pull-request", number: row.number }));
    else if (run.headSha !== "" && row.headSha === run.headSha) {
      add(toThread(row, { kind: "commit", number: row.number }));
    }
  }
  if (run.branch !== null && !run.fromFork && !SHARED_BRANCHES.has(run.branch.toLowerCase())) {
    const onBranch = rows.branches.filter(
      (row) =>
        row.branch === run.branch &&
        run.ownProjectIds.includes(row.projectId) &&
        Date.parse(row.createdAt) <= Date.parse(run.createdAt),
    );
    // Two threads on one branch leave it unknown which of them pushed.
    if (onBranch.length === 1) add(toThread(onBranch[0]!, { kind: "branch" }));
  }
  return [...matched.values()].slice(0, MAX_THREADS_PER_RUN);
}

export const readActionsThreadRows = Effect.fn("readActionsThreadRows")(function* (
  runs: ReadonlyArray<UnmatchedRun>,
): Effect.fn.Return<ActionsThreadRows, SqlError.SqlError, SqlClient.SqlClient> {
  // Each list ends with a value no row holds, since SQL has no empty list.
  const numbers = [...new Set(runs.flatMap((run) => run.pullRequests)), -1];
  const shas = [
    ...new Set(runs.flatMap((run) => (run.headSha === "" ? [] : [run.headSha]))),
    "none",
  ];
  const branches = [
    ...new Set(runs.flatMap((run) => (run.branch === null ? [] : [run.branch]))),
    "",
  ];
  if (runs.length === 0) return { links: [], branches: [] };
  const sql = yield* SqlClient.SqlClient;
  const links = sql<ActionsLinkRow>`
    SELECT t.thread_id AS id, t.project_id AS "projectId", t.title,
      t.created_at AS "createdAt", t.updated_at AS "updatedAt",
      json_extract(link.value, '$.host') AS host,
      json_extract(link.value, '$.repository') AS repository,
      json_extract(link.value, '$.number') AS number,
      json_extract(link.value, '$.snapshot.headSha') AS "headSha"
    FROM orchestration_v2_projection_threads AS t
    JOIN json_each(t.payload_json, '$.pullRequests') AS link
    WHERE json_extract(link.value, '$.source') NOT IN ('stack', 'stack-dismissed')
      AND (json_extract(link.value, '$.number') IN ${sql.in(numbers)}
        OR json_extract(link.value, '$.snapshot.headSha') IN ${sql.in(shas)})
      AND t.deleted_at IS NULL
      AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
    ORDER BY "updatedAt" DESC, id ASC
  `;
  const onBranches = sql<ActionsBranchRow>`
    SELECT t.thread_id AS id, t.project_id AS "projectId", t.title,
      t.created_at AS "createdAt", t.updated_at AS "updatedAt",
      json_extract(t.payload_json, '$.branch') AS branch
    FROM orchestration_v2_projection_threads AS t
    WHERE json_extract(t.payload_json, '$.branch') IN ${sql.in(branches)}
      AND json_extract(t.payload_json, '$.worktreePath') IS NOT NULL
      AND t.deleted_at IS NULL
      AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
    ORDER BY "updatedAt" DESC, id ASC
  `;
  return {
    links: yield* links.pipe(NodeSqliteClient.readOnly),
    branches: yield* onBranches.pipe(NodeSqliteClient.readOnly),
  };
});
