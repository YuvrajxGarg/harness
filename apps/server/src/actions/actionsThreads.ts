import type { ActionsRun, ActionsThread } from "@t3tools/contracts";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import type { ProviderWorkflowRun } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { threadPullRequestKeyOf } from "../sourceControl/threadPullRequests.ts";

const MAX_THREADS_PER_RUN = 5;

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
export interface UnmatchedRun
  extends ProviderWorkflowRun, Pick<ActionsRun, "projectId" | "host" | "repository"> {}

/**
 * The threads VZN knows belong to a run: those linked to a pull request with the run's own commit.
 * A branch name is no proof, since it can be used again for other work, and a wrong name is worse
 * than none.
 */
export function matchActionsThreads(
  run: UnmatchedRun,
  links: ReadonlyArray<ActionsLinkRow>,
): ReadonlyArray<ActionsThread> {
  const keyOf = (number: number) =>
    threadPullRequestKeyOf({ host: run.host, repository: run.repository, number });
  const numbers = new Set(run.pullRequests.map(keyOf));
  const matched = new Map<string, ActionsThread>();
  for (const row of links) {
    const key = threadPullRequestKeyOf(row);
    if (key !== keyOf(row.number) || matched.has(row.id)) continue;
    if (!numbers.has(key) && (run.headSha === "" || row.headSha !== run.headSha)) continue;
    matched.set(row.id, {
      threadId: ThreadId.make(row.id),
      projectId: ProjectId.make(row.projectId),
      title: row.title,
      match: { kind: "commit", number: row.number },
    });
  }
  return [...matched.values()].slice(0, MAX_THREADS_PER_RUN);
}

export const readActionsThreadRows = Effect.fn("readActionsThreadRows")(function* (
  runs: ReadonlyArray<UnmatchedRun>,
): Effect.fn.Return<ReadonlyArray<ActionsLinkRow>, SqlError.SqlError, SqlClient.SqlClient> {
  // Each list ends with a value no row holds, since SQL has no empty list.
  const numbers = [...new Set(runs.flatMap((run) => run.pullRequests)), -1];
  const shas = [
    ...new Set(runs.flatMap((run) => (run.headSha === "" ? [] : [run.headSha]))),
    "none",
  ];
  if (runs.length === 0) return [];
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
  return yield* links.pipe(NodeSqliteClient.readOnly);
});

export interface TestThreadRow {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
}

/** The named threads that still exist; a file may outlive its thread or belong to another install. */
export const readTestThreadRows = Effect.fn("readTestThreadRows")(function* (
  ids: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyArray<TestThreadRow>, SqlError.SqlError, SqlClient.SqlClient> {
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = sql<TestThreadRow>`
    SELECT thread_id AS id, project_id AS "projectId", title
    FROM orchestration_v2_projection_threads
    WHERE thread_id IN ${sql.in(ids)} AND deleted_at IS NULL
  `;
  return yield* rows.pipe(NodeSqliteClient.readOnly);
});
