import {
  PULL_REQUEST_THREAD_LIST_PAGE,
  PullRequestLinkedThreadsResult,
  PullRequestOperationError,
  PullRequestUnavailableError,
  type PullRequestRef,
  type PullRequestThreadListInput,
  type PullRequestThreadListResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { PullRequestProviderError } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  normalizeThreadPullRequestKey,
  threadPullRequestKeyOf,
} from "../sourceControl/threadPullRequests.ts";
import type { PullRequestService } from "./PullRequestService.ts";

const decodeThreads = Schema.decodeUnknownEffect(PullRequestLinkedThreadsResult);
// Hosts that cannot batch answer one request per pull request.
const UNBATCHED_CONCURRENCY = 4;

const isOperationError = Schema.is(PullRequestOperationError);
const isUnavailableError = Schema.is(PullRequestUnavailableError);
const isProviderError = Schema.is(PullRequestProviderError);

/** Hosts answer "not found" for what an account may not see. */
const isAccessDenied = (error: unknown) =>
  isOperationError(error) &&
  (error.reason === "not-found" ||
    (isProviderError(error.cause) &&
      (error.cause.reason === "not-found" || error.cause.reason === "forbidden")));

function failureDetail(error: unknown): string {
  if (isOperationError(error)) return error.detail;
  return isUnavailableError(error) ? error.message : "The pull requests could not be read.";
}

interface LinkRow {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly archivedAt: string | null;
  readonly settled: number;
  readonly routeProjectId: string | null;
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly url: string;
  readonly linkedAt: string;
  readonly state: string | null;
  readonly pullRequestTitle: string | null;
  readonly headBranch: string | null;
}

/**
 * The pull requests any thread made or linked, newest first. Saved titles and states only choose
 * the page: what is returned is read from the host now, so an account that lost access sees none.
 */
export const listThreadPullRequests = Effect.fn("listThreadPullRequests")(
  function* (
    input: PullRequestThreadListInput,
    pullRequests: Pick<
      PullRequestService["Service"],
      "summary" | "batchesReads" | "withSharedProjectReads"
    >,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<LinkRow>`
      SELECT t.thread_id AS id, t.project_id AS "projectId", t.title,
        t.archived_at AS "archivedAt",
        (json_extract(t.payload_json, '$.settledAt') IS NOT NULL
          OR json_extract(t.payload_json, '$.settledOverride') IS 'settled') AS settled,
        COALESCE(
          (SELECT p.project_id FROM projection_projects AS p
            WHERE p.project_id = t.project_id AND p.deleted_at IS NULL),
          (SELECT p.project_id FROM projection_projects AS p
            WHERE p.deleted_at IS NULL ORDER BY p.project_id LIMIT 1)
        ) AS "routeProjectId",
        json_extract(link.value, '$.host') AS host,
        json_extract(link.value, '$.repository') AS repository,
        json_extract(link.value, '$.number') AS number,
        json_extract(link.value, '$.url') AS url,
        json_extract(link.value, '$.linkedAt') AS "linkedAt",
        json_extract(link.value, '$.snapshot.state') AS state,
        json_extract(link.value, '$.snapshot.title') AS "pullRequestTitle",
        json_extract(link.value, '$.snapshot.headBranch') AS "headBranch"
      FROM orchestration_v2_projection_threads AS t
      JOIN json_each(t.payload_json, '$.pullRequests') AS link
      WHERE json_extract(link.value, '$.source') != 'stack-dismissed'
        AND t.deleted_at IS NULL
        AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
      ORDER BY t.updated_at DESC, t.thread_id ASC
    `.pipe(NodeSqliteClient.readOnly);

    const byKey = new Map<string, { sortKey: string; rows: Array<LinkRow> }>();
    for (const row of rows) {
      const key = threadPullRequestKeyOf(row);
      const held = byKey.get(key);
      // The first link dates a pull request, so linking it again cannot move it between pages.
      const sortKey = `${row.linkedAt} ${key}`;
      if (held === undefined) byKey.set(key, { sortKey, rows: [row] });
      else {
        held.rows.push(row);
        if (sortKey < held.sortKey) held.sortKey = sortKey;
      }
    }
    const query = input.query?.toLowerCase();
    const matching = [...byKey.values()]
      .filter(({ rows }) => {
        const states = rows.flatMap(({ state }) => (state === null ? [] : [state]));
        if (input.state !== "all" && states.length > 0 && !states.includes(input.state)) {
          return false;
        }
        return (
          query === undefined ||
          rows.some((row) =>
            [`${row.repository}#${row.number}`, row.url, row.pullRequestTitle, row.headBranch].some(
              (text) => text?.toLowerCase().includes(query),
            ),
          )
        );
      })
      .toSorted((left, right) => (left.sortKey < right.sortKey ? 1 : -1));
    const { cursor } = input;
    const remaining =
      cursor === undefined ? matching : matching.filter(({ sortKey }) => sortKey < cursor);
    const page = remaining.slice(0, PULL_REQUEST_THREAD_LIST_PAGE);

    const read = Effect.fnUntraced(function* ({ rows }: (typeof page)[number]) {
      const row = rows[0]!;
      if (row.routeProjectId === null) return null;
      const { host } = normalizeThreadPullRequestKey(row);
      const reference = {
        projectId: row.routeProjectId,
        host,
        repository: row.repository,
        number: row.number,
      } as PullRequestRef;
      const batches = yield* pullRequests.batchesReads(reference);
      return { host, rows, reference, batches };
    });
    const reads = yield* pullRequests.withSharedProjectReads(
      Effect.gen(function* () {
        const targets = (yield* Effect.forEach(page, read)).flatMap((target) =>
          target === null ? [] : [target],
        );
        const readAll = (batched: boolean) =>
          Effect.forEach(
            targets.filter(({ batches }) => batches === batched),
            ({ host, rows, reference }) =>
              pullRequests.summary(reference, { bypassCache: true }).pipe(
                Effect.zip(
                  decodeThreads({
                    threads: rows.map(({ id, projectId, title, archivedAt, settled }) => ({
                      id,
                      projectId,
                      title,
                      archivedAt,
                      settled: settled === 1,
                    })),
                  }),
                ),
                Effect.map(([summary, { threads }]) => ({ host, summary, threads, rows })),
                Effect.result,
              ),
            { concurrency: batched ? "unbounded" : UNBATCHED_CONCURRENCY },
          );
        return [...(yield* readAll(true)), ...(yield* readAll(false))];
      }),
    );
    const entries = reads.flatMap((result) => (Result.isSuccess(result) ? [result.success] : []));
    const failures = reads.flatMap((result) =>
      Result.isFailure(result) && !isAccessDenied(result.failure) ? [result.failure] : [],
    );
    const unreadable = reads.length - entries.length - failures.length;
    const unrouted = page.length - reads.length;
    const byRows = new Map(entries.map((entry) => [entry.rows, entry]));
    return {
      entries: page.flatMap(({ rows }) => {
        const entry = byRows.get(rows);
        if (entry === undefined) return [];
        const { rows: _rows, ...shown } = entry;
        return input.state === "all" || shown.summary.state === input.state ? [shown] : [];
      }),
      unreadable,
      failed: failures.length + unrouted,
      failedDetail:
        failures.length > 0
          ? failureDetail(failures[0])
          : unrouted > 0
            ? "Add a project to read these pull requests."
            : null,
      nextCursor: remaining.length > page.length ? page.at(-1)!.sortKey : null,
    } satisfies PullRequestThreadListResult;
  },
  Effect.mapError(
    (cause) =>
      new PullRequestOperationError({
        operation: "threadList",
        detail: "Could not load the pull requests threads made.",
        cause,
      }),
  ),
);
