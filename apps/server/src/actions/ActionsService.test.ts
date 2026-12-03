import { ProjectId, SourceControlProviderKind, type ActionsRunRef } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import {
  PullRequestProviderError,
  type ProviderWorkflowRun,
  type ProviderWorkflowRuns,
  type PullRequestProviderApi,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ActionsService from "./ActionsService.ts";
import { matchActionsThreads, type UnmatchedRun } from "./actionsThreads.ts";

const encodePayload = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const SHA = "a".repeat(40);
const CREATED_AT = "2026-12-02T00:00:00.000Z";

const run = (over: Partial<ProviderWorkflowRun> = {}): ProviderWorkflowRun => ({
  id: 10,
  attempt: 1,
  number: 1,
  workflowId: 9,
  workflow: "CI",
  title: "Fix it",
  event: "pull_request",
  branch: "fix/it",
  headSha: SHA,
  status: "running",
  url: "https://github.com/acme/web/actions/runs/10",
  createdAt: CREATED_AT,
  startedAt: CREATED_AT,
  completedAt: null,
  fromFork: false,
  pullRequests: [7],
  ...over,
});

const failure = (reason: PullRequestProviderError["reason"], retryAt?: number) =>
  new PullRequestProviderError({
    provider: SourceControlProviderKind.make("github"),
    operation: "test",
    reason,
    detail: "detail",
    ...(retryAt === undefined ? {} : { retryAt }),
  });

const repository = (name: string, runsApi: ProviderWorkflowRuns) => ({
  cursorKey: `github.com acme/${name}`,
  project: {
    id: ProjectId.make(`project-${name}`),
    title: name,
    workspaceRoot: `/w/${name}`,
    defaultModelSelection: null,
    scripts: [],
    repositoryIdentity: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  },
  // Only the runs are read here.
  api: { workflowRuns: runsApi } as unknown as PullRequestProviderApi,
  kind: SourceControlProviderKind.make("github"),
  repository: `acme/${name}`,
  host: "github.com",
  remote: `github.com/acme/${name}`,
  repositoryKey: null,
  ownProjectIds: [ProjectId.make(`project-${name}`)],
});

function makeRuns(over: Partial<ProviderWorkflowRuns> = {}) {
  const calls: Array<string> = [];
  let account = "one";
  const api: ProviderWorkflowRuns = {
    identity: () => Effect.sync(() => account),
    list: () => Effect.succeed({ runs: [run()], quota: null }),
    jobs: () => Effect.succeed({ jobs: [], truncated: false, quota: null }),
    jobLog: () => Effect.succeed({ lines: ["boom"], truncated: false }),
    ...over,
  };
  const counted: ProviderWorkflowRuns = {
    identity: api.identity,
    list: (input) => Effect.suspend(() => (calls.push("list"), api.list(input))),
    jobs: (input) => Effect.suspend(() => (calls.push("jobs"), api.jobs(input))),
    jobLog: (input) => Effect.suspend(() => (calls.push("log"), api.jobLog(input))),
  };
  return { api: counted, calls, switchAccount: (next: string) => (account = next) };
}

const withService = <A, E>(
  repositories: ReadonlyArray<ReturnType<typeof repository>>,
  use: Effect.Effect<A, E, ActionsService.ActionsService | SqlClient.SqlClient>,
) =>
  use.pipe(
    Effect.provide(
      ActionsService.layer.pipe(
        Layer.provide(
          Layer.mock(PullRequestService.PullRequestService)({
            workspaceRepositories: Effect.succeed(repositories),
          }),
        ),
        Layer.provideMerge(SqlitePersistence.layerMemory),
      ),
    ),
  );

const ref: ActionsRunRef = {
  projectId: ProjectId.make("project-web"),
  host: "github.com",
  repository: "acme/web",
  runId: 10,
  attempt: 1,
};

describe("ActionsService", () => {
  it.effect("shares one read between many lists until it is due again", () => {
    const runs = makeRuns();
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        yield* Effect.all([actions.list({}), actions.list({}), actions.list({})], {
          concurrency: "unbounded",
        });
        expect(runs.calls).toEqual(["list"]);
        yield* TestClock.adjust("15 seconds");
        yield* actions.list({});
        expect(runs.calls).toEqual(["list", "list"]);
      }),
    );
  });

  it.effect(
    "keeps a repository's runs through a rate limit, and asks nothing until it ends",
    () => {
      let limited = false;
      const runs = makeRuns({
        list: () =>
          limited
            ? Effect.fail(failure("rate-limited", 120_000))
            : Effect.succeed({ runs: [run()], quota: null }),
      });
      return withService(
        [repository("web", runs.api)],
        Effect.gen(function* () {
          const actions = yield* ActionsService.ActionsService;
          yield* actions.list({});
          limited = true;
          yield* TestClock.adjust("15 seconds");
          const held = yield* actions.list({});
          expect(held.runs).toHaveLength(1);
          expect(held.repositories[0]!.error).toMatchObject({
            reason: "rate-limited",
            retryAt: 120_000,
          });
          yield* TestClock.adjust("60 seconds");
          yield* actions.list({ refresh: true });
          expect(runs.calls).toHaveLength(2);
          yield* TestClock.adjust("45 seconds");
          yield* actions.list({});
          expect(runs.calls).toHaveLength(3);
        }),
      );
    },
  );

  it.effect("shows none of another account's runs, or of a repository it lost", () => {
    let allowed = true;
    const runs = makeRuns({
      list: () =>
        allowed
          ? Effect.succeed({ runs: [run()], quota: null })
          : Effect.fail(failure("not-found")),
    });
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        expect((yield* actions.list({})).runs).toHaveLength(1);
        allowed = false;
        runs.switchAccount("two");
        const other = yield* actions.list({});
        expect(other.runs).toEqual([]);
        expect(other.repositories[0]!.error?.reason).toBe("no-access");
        runs.switchAccount("one");
        yield* TestClock.adjust("15 seconds");
        expect((yield* actions.list({})).runs).toEqual([]);
      }),
    );
  });

  it.effect("reports a signed-out server and one broken repository beside a good one", () => {
    const good = makeRuns();
    const signedOut = makeRuns({ identity: () => Effect.fail(failure("unauthenticated")) });
    return withService(
      [repository("web", good.api), repository("api", signedOut.api)],
      Effect.gen(function* () {
        const result = yield* (yield* ActionsService.ActionsService).list({});
        expect(result.runs).toHaveLength(1);
        expect(result.repositories.map(({ error }) => error?.reason ?? null)).toEqual([
          null,
          "signed-out",
        ]);
        expect(signedOut.calls).toEqual([]);
      }),
    );
  });

  it.effect("refuses a repository outside the workspace without asking GitHub", () => {
    const runs = makeRuns();
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        const outside = { ...ref, repository: "someone/private" };
        expect(yield* Effect.flip(actions.jobs(outside))).toMatchObject({ reason: "no-access" });
        expect(yield* Effect.flip(actions.jobLog({ ...outside, jobId: 1 }))).toMatchObject({
          reason: "no-access",
        });
        expect(runs.calls).toEqual([]);
      }),
    );
  });

  it.effect("reads a run's jobs once more after it ends, then never again", () => {
    let status: "running" | "passed" = "running";
    const runs = makeRuns({
      list: () => Effect.succeed({ runs: [run({ status })], quota: null }),
    });
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        const jobReads = () => runs.calls.filter((call) => call === "jobs").length;
        yield* actions.list({});
        yield* actions.jobs(ref);
        yield* actions.jobs(ref);
        expect(jobReads()).toBe(1);
        status = "passed";
        yield* TestClock.adjust("15 seconds");
        yield* actions.list({});
        yield* actions.jobs(ref);
        expect(jobReads()).toBe(2);
        yield* TestClock.adjust("1 hour");
        yield* actions.jobs(ref);
        expect(jobReads()).toBe(2);
      }),
    );
  });

  it.effect("reads a log once", () => {
    const runs = makeRuns();
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        yield* actions.jobLog({ ...ref, jobId: 5 });
        expect(yield* actions.jobLog({ ...ref, jobId: 5 })).toMatchObject({ lines: ["boom"] });
        expect(runs.calls).toEqual(["log"]);
      }),
    );
  });

  it.effect("finds the thread a pull request is linked to in the database", () => {
    const runs = makeRuns();
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const threads = [
          { id: "linked", links: [{ number: 7, source: "agent" }] },
          { id: "dismissed", links: [{ number: 7, source: "stack-dismissed" }] },
          { id: "side", links: [{ number: 7, source: "agent" }], lineage: { sideChat: true } },
          { id: "other", links: [{ number: 8, source: "agent" }] },
          { id: "elsewhere", links: [{ number: 7, source: "agent", repository: "acme/api" }] },
        ];
        for (const { id, links, lineage } of threads) {
          const payload = yield* encodePayload({
            branch: null,
            worktreePath: null,
            lineage: lineage ?? {},
            pullRequests: links.map((link) => ({
              host: "github.com",
              repository: "acme/web",
              snapshot: null,
              ...link,
            })),
          });
          yield* sql`
            INSERT INTO orchestration_v2_projection_threads (
              thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
              created_at, updated_at, payload_json
            ) VALUES (${id}, 'project-web', ${id}, 'codex', 'full-access', 'default',
              ${CREATED_AT}, ${CREATED_AT}, ${payload})
          `;
        }
        const result = yield* (yield* ActionsService.ActionsService).list({});
        expect(result.runs[0]!.threads).toEqual([
          {
            threadId: "linked",
            projectId: "project-web",
            title: "linked",
            match: { kind: "pull-request", number: 7 },
          },
        ]);
      }),
    );
  });
});

describe("matching a run to threads", () => {
  const unmatched = (over: Partial<UnmatchedRun> = {}): UnmatchedRun => ({
    ...run(),
    projectId: ProjectId.make("project-web"),
    host: "github.com",
    repository: "acme/web",
    ownProjectIds: ["project-app", "project-web"],
    ...over,
  });
  const thread = {
    id: "t",
    projectId: "project-web",
    title: "T",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: CREATED_AT,
  };
  const link = { ...thread, host: "github.com", repository: "Acme/Web", number: 7, headSha: null };
  const onBranch = { ...thread, branch: "fix/it" };
  const kinds = (run: UnmatchedRun, rows: Parameters<typeof matchActionsThreads>[1]) =>
    matchActionsThreads(run, rows).map(({ match }) => match.kind);

  it("uses the pull request, then its commit", () => {
    expect(kinds(unmatched(), { links: [link], branches: [] })).toEqual(["pull-request"]);
    const push = unmatched({ event: "push", branch: "main" });
    expect(kinds(push, { links: [link], branches: [] })).toEqual([]);
    expect(kinds(push, { links: [{ ...link, headSha: SHA }], branches: [] })).toEqual(["commit"]);
  });

  it("uses a branch only when it is one thread's own", () => {
    const push = unmatched({ event: "push", pullRequests: [] });
    expect(kinds(push, { links: [], branches: [onBranch] })).toEqual(["branch"]);
    const none: ReadonlyArray<readonly [UnmatchedRun, ReadonlyArray<typeof onBranch>]> = [
      [push, [onBranch, { ...onBranch, id: "t2" }]],
      [{ ...push, branch: "dev" }, [{ ...onBranch, branch: "dev" }]],
      [{ ...push, fromFork: true }, [onBranch]],
      [{ ...push, ownProjectIds: [] }, [onBranch]],
      [push, [{ ...onBranch, projectId: "another" }]],
      [push, [{ ...onBranch, createdAt: "2026-12-03T00:00:00.000Z" }]],
    ];
    for (const [candidate, branches] of none) {
      expect(kinds(candidate, { links: [], branches })).toEqual([]);
    }
  });
});
