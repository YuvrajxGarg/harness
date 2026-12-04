import {
  ProjectId,
  SourceControlProviderKind,
  type ActionsRelease,
  type ActionsRunRef,
} from "@t3tools/contracts";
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
});

function makeRuns(over: Partial<ProviderWorkflowRuns> = {}) {
  const calls: Array<string> = [];
  let account = "one";
  const api: ProviderWorkflowRuns = {
    identity: () => Effect.sync(() => account),
    list: () => Effect.succeed({ runs: [run()], quota: null }),
    listOfCommit: () => Effect.succeed({ runs: [run()], quota: null }),
    releases: () => Effect.succeed({ releases: [], quota: null }),
    jobs: () => Effect.succeed({ jobs: [], truncated: false, quota: null }),
    jobLog: () => Effect.succeed({ lines: ["boom"], truncated: false }),
    ...over,
  };
  const counted: ProviderWorkflowRuns = {
    identity: api.identity,
    list: (input) => Effect.suspend(() => (calls.push("list"), api.list(input))),
    listOfCommit: (input) =>
      Effect.suspend(() => (calls.push(`commit ${input.sha}`), api.listOfCommit(input))),
    releases: (input) => Effect.suspend(() => (calls.push("releases"), api.releases(input))),
    jobs: (input) => Effect.suspend(() => (calls.push("jobs"), api.jobs(input))),
    jobLog: (input) => Effect.suspend(() => (calls.push("log"), api.jobLog(input))),
    ...(api.access === undefined ? {} : { access: api.access }),
    ...(api.control === undefined ? {} : { control: api.control }),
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

  it.effect("asks the host on every read of jobs and logs, so neither outlives access", () => {
    let allowed = true;
    const answer = <A>(value: A) =>
      Effect.suspend(() => (allowed ? Effect.succeed(value) : Effect.fail(failure("not-found"))));
    const runs = makeRuns({
      list: () => Effect.succeed({ runs: [run({ status: "passed" })], quota: null }),
      jobs: () => answer({ jobs: [], truncated: false, quota: null }),
      jobLog: () => answer({ lines: ["private"], truncated: false }),
    });
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        yield* actions.list({});
        yield* actions.jobs(ref);
        yield* actions.jobLog({ ...ref, jobId: 5 });
        allowed = false;
        expect(yield* Effect.flip(actions.jobs(ref))).toMatchObject({ reason: "no-access" });
        expect(yield* Effect.flip(actions.jobLog({ ...ref, jobId: 5 }))).toMatchObject({
          reason: "no-access",
        });
      }),
    );
  });

  const released = (over: Partial<ActionsRelease> = {}): ActionsRelease => ({
    tag: "v1.2.0",
    state: "published",
    url: "https://github.com/acme/web/releases/tag/v1.2.0",
    publishedAt: CREATED_AT,
    files: [],
    ...over,
  });
  const asked = {
    host: "github.com",
    commit: { repository: "acme/web", sha: SHA },
    release: { repository: "acme/site", version: "v1.2.0" },
  };

  it.effect("shares one read of a release between cards, and sees it published", () => {
    let state: ActionsRelease["state"] = "draft";
    const web = makeRuns();
    const site = makeRuns({
      releases: () =>
        Effect.succeed({
          releases: [released({ tag: "v1.2.00" }), released({ state })],
          quota: null,
        }),
    });
    return withService(
      [repository("web", web.api), repository("site", site.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        const [first] = yield* Effect.all([actions.release(asked), actions.release(asked)], {
          concurrency: "unbounded",
        });
        expect(first).toMatchObject({
          commit: { runs: [{ id: 10, repository: "acme/web", threads: [] }], error: null },
          release: { found: { state: "draft" }, error: null },
        });
        expect([web.calls, site.calls]).toEqual([[`commit ${SHA}`], ["releases"]]);
        state = "published";
        yield* TestClock.adjust("15 seconds");
        expect((yield* actions.release(asked)).release?.found?.state).toBe("published");
      }),
    );
  });

  it.effect("reads no release or commit of a repository outside the workspace", () => {
    const runs = makeRuns();
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        const read = yield* actions.release({
          ...asked,
          commit: { repository: "someone/private", sha: SHA },
        });
        expect(read.commit).toMatchObject({ runs: [], error: { reason: "no-access" } });
        expect(read.release).toMatchObject({ found: null, error: { reason: "no-access" } });
        expect(runs.calls).toEqual([]);
      }),
    );
  });

  it.effect("forgets a release and its runs with the account, and when access is lost", () => {
    let allowed = true;
    const answer = <A>(value: A) =>
      Effect.suspend(() => (allowed ? Effect.succeed(value) : Effect.fail(failure("not-found"))));
    const runs = makeRuns({
      listOfCommit: () => answer({ runs: [run()], quota: null }),
      releases: () => answer({ releases: [released()], quota: null }),
    });
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        const own = { ...asked, release: { repository: "acme/web", version: "1.2.0" } };
        expect((yield* actions.release(own)).release?.found).not.toBeNull();
        allowed = false;
        runs.switchAccount("two");
        for (const account of ["two", "one"]) {
          runs.switchAccount(account);
          yield* TestClock.adjust("15 seconds");
          expect(yield* actions.release(own)).toMatchObject({
            commit: { runs: [], error: { reason: "no-access" } },
            release: { found: null, error: { reason: "no-access" } },
          });
        }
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
          // Alone on the run's branch, which proves nothing.
          { id: "on-branch", links: [], branch: "fix/it" },
          { id: "other", links: [{ number: 8, source: "agent" }] },
          { id: "elsewhere", links: [{ number: 7, source: "agent", repository: "acme/api" }] },
        ];
        for (const { id, links, lineage, branch } of threads) {
          const payload = yield* encodePayload({
            branch: branch ?? null,
            worktreePath: branch === undefined ? null : "/w/tree",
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
            match: { kind: "commit", number: 7 },
          },
        ]);
      }),
    );
  });
});

describe("rerun and cancel", () => {
  it.effect("asks for write access, and controls only workspace runs", () => {
    const controls: Array<string> = [];
    const runs = makeRuns({
      access: () => Effect.succeed({ canControlRuns: true, quota: null }),
      control: (input) =>
        Effect.sync(() => {
          controls.push(`${input.control} ${input.runId}/${input.attempt}`);
        }),
    });
    return withService(
      [repository("web", runs.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        expect(yield* actions.access({ host: "github.com", repository: "acme/web" })).toEqual({
          canControlRuns: true,
        });
        yield* actions.control({ ...ref, control: "cancel" });
        expect(controls).toEqual(["cancel 10/1"]);
        const outside = yield* Effect.flip(
          actions.control({ ...ref, repository: "acme/other", control: "rerun" }),
        );
        expect(outside.reason).toBe("no-access");
        expect(controls).toHaveLength(1);
      }),
    );
  });

  it.effect("says no access where the host can't control runs, and passes a refusal on", () => {
    const plain = makeRuns();
    const refusing = makeRuns({
      access: () => Effect.succeed({ canControlRuns: false, quota: null }),
      control: () => Effect.fail(failure("forbidden")),
    });
    return withService(
      [repository("web", plain.api), repository("app", refusing.api)],
      Effect.gen(function* () {
        const actions = yield* ActionsService.ActionsService;
        expect(
          (yield* actions.access({ host: "github.com", repository: "acme/web" })).canControlRuns,
        ).toBe(false);
        expect((yield* Effect.flip(actions.control({ ...ref, control: "rerun" }))).reason).toBe(
          "failed",
        );
        const refused = yield* Effect.flip(
          actions.control({ ...ref, repository: "acme/app", control: "rerun" }),
        );
        expect(refused.reason).toBe("no-access");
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
  const kinds = (run: UnmatchedRun, rows: Parameters<typeof matchActionsThreads>[1]) =>
    matchActionsThreads(run, rows).map(({ match }) => match);

  it("uses only the commit of a linked pull request", () => {
    const commit = [{ kind: "commit", number: 7 }];
    expect(kinds(unmatched(), [link])).toEqual(commit);
    const push = unmatched({ event: "push", branch: "main", pullRequests: [] });
    expect(kinds(push, [{ ...link, headSha: SHA }])).toEqual(commit);
    expect(kinds(unmatched({ pullRequests: [7] }), [{ ...link, number: 8 }])).toEqual([]);
    expect(kinds({ ...push, headSha: "" }, [{ ...link, headSha: "" }])).toEqual([]);
    expect(kinds(unmatched(), [{ ...link, repository: "acme/api" }])).toEqual([]);
  });

  it("names no thread when a branch is used again by another pull request", () => {
    // The branch of the old run now belongs to #8, whose thread is the only one on it.
    const old = unmatched({ pullRequests: [] });
    expect(kinds(old, [{ ...link, number: 8, headSha: "b".repeat(40) }])).toEqual([]);
  });
});
