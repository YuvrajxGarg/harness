import {
  PullRequestOperationError,
  type PullRequestRef,
  type PullRequestState,
  type PullRequestSummary,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import { PullRequestProviderError } from "@t3tools/source-control-core/server/PullRequestProvider";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { listThreadPullRequests } from "./threadPullRequestList.ts";

const encodePayload = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const insertProject = (id: string, deletedAt: string | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_projects (
        project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
      ) VALUES (${id}, ${id}, ${`/tmp/${id}`}, '[]', '2026-09-01', '2026-09-01', ${deletedAt})
    `;
  });

const insertThread = (input: {
  readonly id: string;
  readonly links: ReadonlyArray<{
    readonly number: number;
    readonly state?: PullRequestState;
    readonly repository?: string;
    readonly source?: string;
    readonly day?: string;
  }>;
  readonly projectId?: string;
  readonly archived?: boolean;
  readonly deleted?: boolean;
  readonly sideChat?: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-09-01T00:00:00.000Z";
    const payload = yield* encodePayload({
      lineage: { sideChat: input.sideChat === true },
      settledAt: null,
      settledOverride: null,
      pullRequests: input.links.map(({ number, state, repository, source, day }) => ({
        host: "github.com",
        repository: repository ?? "acme/web",
        number,
        url: `https://github.com/${repository ?? "acme/web"}/pull/${number}`,
        source: source ?? "created",
        linkedAt: `2026-09-${day ?? "01"}T00:00:00.000Z`,
        snapshot:
          state === undefined ? null : { state, title: `Change ${number}`, headBranch: "fix" },
        stack: null,
      })),
    });
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (
        ${input.id}, ${input.projectId ?? "project"}, ${input.id}, 'codex', 'full-access', 'default',
        ${at}, ${at}, ${input.archived === true ? at : null},
        ${input.deleted === true ? at : null}, ${payload}
      )
    `;
  });

const host = (
  states: ReadonlyMap<number, PullRequestState>,
  reads: Array<PullRequestRef & { readonly bypassCache: boolean }> = [],
) => ({
  batchesReads: () => Effect.succeed(true),
  withSharedProjectReads: <A, E, R>(effect: Effect.Effect<A, E, R>) => effect,
  summary: (
    input: PullRequestRef,
    options?: { readonly bypassCache?: boolean },
  ): Effect.Effect<PullRequestSummary, PullRequestOperationError> =>
    Effect.suspend(() => {
      reads.push({ ...input, bypassCache: options?.bypassCache === true });
      const state = states.get(input.number);
      return state === undefined
        ? Effect.fail(
            new PullRequestOperationError({
              operation: "summary",
              detail: "Not found.",
              reason: "not-found",
            }),
          )
        : Effect.succeed({
            provider: "github" as PullRequestSummary["provider"],
            projectId: input.projectId,
            repository: input.repository,
            number: input.number,
            title: `Change ${input.number}`,
            url: `https://github.com/${input.repository}/pull/${input.number}`,
            state,
            headBranch: "fix",
            baseBranch: "main",
            updatedAt: "2026-09-02T00:00:00.000Z",
          });
    }),
});

it.effect("lists what every thread made, merged or archived, with its threads", () =>
  Effect.gen(function* () {
    yield* insertProject("project", null);
    yield* insertProject("removed", "2026-09-01");
    yield* insertThread({ id: "child", links: [{ number: 1, state: "merged" }] });
    yield* insertThread({
      id: "lead",
      links: [
        { number: 1, state: "merged", source: "agent" },
        { number: 2, state: "open", day: "02" },
      ],
    });
    yield* insertThread({
      id: "archived",
      archived: true,
      projectId: "removed",
      links: [{ number: 3, state: "closed", repository: "acme/no-project", day: "03" }],
    });
    yield* insertThread({ id: "deleted", deleted: true, links: [{ number: 4, state: "open" }] });
    yield* insertThread({ id: "side", sideChat: true, links: [{ number: 5, state: "open" }] });
    yield* insertThread({
      id: "dismissed",
      links: [{ number: 6, state: "open", source: "stack-dismissed" }],
    });
    const reads: Array<PullRequestRef & { readonly bypassCache: boolean }> = [];
    const service = host(
      new Map<number, PullRequestState>([
        [1, "merged"],
        [2, "merged"],
        [3, "closed"],
        [4, "open"],
        [5, "open"],
        [6, "open"],
      ]),
      reads,
    );
    const all = yield* listThreadPullRequests({ state: "all" }, service);
    expect(
      all.entries.map(({ summary, threads }) => [summary.number, threads.map(({ id }) => id)]),
    ).toEqual([
      [3, ["archived"]],
      [2, ["lead"]],
      [1, ["child", "lead"]],
    ]);
    // A removed project cannot route the read, and no cached answer may stand in for access.
    expect(reads.map(({ projectId, bypassCache }) => [projectId, bypassCache])).toEqual([
      ["project", true],
      ["project", true],
      ["project", true],
    ]);
    // The host's state decides: #2 was saved open and has merged since.
    const open = yield* listThreadPullRequests({ state: "open" }, service);
    expect(open.entries).toEqual([]);
    const found = yield* listThreadPullRequests({ state: "all", query: "no-project" }, service);
    expect(found.entries.map(({ summary }) => summary.number)).toEqual([3]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("never returns a saved pull request the account in use cannot read", () =>
  Effect.gen(function* () {
    yield* insertProject("project", null);
    yield* insertThread({
      id: "thread",
      links: [
        { number: 1, state: "merged" },
        { number: 2, state: "merged" },
      ],
    });
    const result = yield* listThreadPullRequests(
      { state: "all" },
      host(new Map<number, PullRequestState>([[1, "merged"]])),
    );
    expect(result.entries.map(({ summary }) => summary.number)).toEqual([1]);
    expect([result.unreadable, result.failed]).toEqual([1, 0]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("reads one page at a time and reaches every pull request", () =>
  Effect.gen(function* () {
    yield* insertProject("project", null);
    const numbers = Array.from({ length: 60 }, (_, index) => index + 1);
    yield* insertThread({
      id: "thread",
      links: numbers.map((number) => ({ number, state: "merged" as const })),
    });
    const reads: Array<PullRequestRef & { readonly bypassCache: boolean }> = [];
    const service = host(new Map(numbers.map((number) => [number, "merged" as const])), reads);
    const seen: Array<number> = [];
    const readsPerPage: Array<number> = [];
    let cursor: string | null = null;
    do {
      const before = reads.length;
      const page: Effect.Success<ReturnType<typeof listThreadPullRequests>> =
        yield* listThreadPullRequests(
          { state: "all", ...(cursor === null ? {} : { cursor }) },
          service,
        );
      seen.push(...page.entries.map(({ summary }) => summary.number));
      readsPerPage.push(reads.length - before);
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(readsPerPage).toEqual([25, 25, 10]);
    expect(seen.toSorted((left, right) => left - right)).toEqual(numbers);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "reports a rate limit as a failure, not as missing access, and keeps the other rows",
  () =>
    Effect.gen(function* () {
      yield* insertProject("project", null);
      yield* insertThread({
        id: "thread",
        links: [
          { number: 1, state: "merged" },
          { number: 2, state: "merged" },
          { number: 3, state: "merged" },
        ],
      });
      const working = host(new Map<number, PullRequestState>([[1, "merged"]]));
      const result = yield* listThreadPullRequests(
        { state: "all" },
        {
          ...working,
          summary: (input, options) =>
            input.number === 2
              ? Effect.fail(
                  new PullRequestOperationError({
                    operation: "summary",
                    detail: "Rate limited until 10:00.",
                    cause: new PullRequestProviderError({
                      provider: SourceControlProviderKind.make("github"),
                      operation: "summary",
                      reason: "rate-limited",
                      detail: "Rate limited until 10:00.",
                    }),
                  }),
                )
              : working.summary(input, options),
        },
      );
      expect(result.entries.map(({ summary }) => summary.number)).toEqual([1]);
      expect([result.unreadable, result.failed, result.failedDetail]).toEqual([
        1,
        1,
        "Rate limited until 10:00.",
      ]);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
