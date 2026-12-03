import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import * as GitHubActions from "./GitHubActions.ts";
import { decodeJobs, decodeRuns, failureLines, toActionsStatus } from "./gitHubActionsJson.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

const WEB = "https://github.com/acme/web";
const SHA = "a".repeat(40);
const runRow = (over: Readonly<Record<string, unknown>> = {}) => ({
  id: 10,
  run_attempt: 2,
  run_number: 4,
  workflow_id: 99,
  name: "CI",
  display_title: "Fix it",
  event: "pull_request",
  head_branch: "fix/it",
  head_sha: SHA,
  status: "in_progress",
  conclusion: null,
  created_at: "2026-12-01T00:00:00Z",
  run_started_at: "2026-12-01T00:00:05Z",
  updated_at: "2026-12-01T00:01:00Z",
  html_url: "javascript:alert(1)",
  repository: { id: 1 },
  head_repository: { id: 1 },
  pull_requests: [{ number: 7, base: { repo: { id: 1 } } }],
  ...over,
});
const runs = (...rows: ReadonlyArray<unknown>) =>
  decodeRuns(JSON.stringify({ workflow_runs: rows }), WEB);

describe("reading runs", () => {
  it.each([
    ["queued", null, "waiting"],
    ["requested", null, "waiting"],
    ["pending", null, "waiting"],
    ["in_progress", null, "running"],
    ["completed", "success", "passed"],
    ["completed", "failure", "failed"],
    ["completed", "timed_out", "failed"],
    ["completed", "startup_failure", "failed"],
    ["completed", "cancelled", "cancelled"],
    ["completed", "skipped", "skipped"],
    ["completed", "action_required", "neutral"],
    ["completed", "something_new", "neutral"],
  ])("reads %s/%s as %s", (status, conclusion, expected) => {
    expect(toActionsStatus(status, conclusion)).toBe(expected);
  });

  it("keeps good rows beside bad ones and never uses a link GitHub sent", () => {
    const decoded = Result.getOrThrow(runs(runRow(), { id: "no" }, runRow({ id: -1 })));
    expect(decoded).toEqual([
      expect.objectContaining({
        id: 10,
        attempt: 2,
        url: `${WEB}/actions/runs/10`,
        status: "running",
        completedAt: null,
        fromFork: false,
        pullRequests: [7],
      }),
    ]);
  });

  it("cleans hidden and terminal characters out of names", () => {
    const [run] = Result.getOrThrow(
      runs(
        runRow({
          display_title: "\u001b[31mred\u001b[0m \u202eevil\u2066\u0000 name",
          head_sha: "../../x",
          name: "  ",
        }),
      ),
    );
    expect(run).toMatchObject({ title: "red evil name", workflow: "Workflow", headSha: "" });
  });

  it("marks forks and drops pull requests of another repository", () => {
    const [run] = Result.getOrThrow(
      runs(
        runRow({
          head_repository: { id: 2 },
          pull_requests: [{ number: 7, base: { repo: { id: 2 } } }],
        }),
      ),
    );
    expect(run).toMatchObject({ fromFork: true, pullRequests: [] });
    expect(Result.getOrThrow(runs(runRow({ head_repository: null })))[0]!.fromFork).toBe(true);
  });

  it("fails on an answer that is not a run list", () => {
    expect(Result.isFailure(decodeRuns("<html>", WEB))).toBe(true);
    expect(Result.isFailure(decodeRuns("{}", WEB))).toBe(true);
  });
});

describe("reading jobs", () => {
  it("gives skipped and waiting jobs no times, and cuts unfilled names", () => {
    const { jobs } = Result.getOrThrow(
      decodeJobs(
        JSON.stringify({
          total_count: 3,
          jobs: [
            {
              id: 1,
              name: "Test (${{ matrix.part }})",
              status: "completed",
              conclusion: "skipped",
              started_at: "2026-12-01T00:00:00Z",
              completed_at: "2026-12-01T00:00:00Z",
            },
            { id: 2, name: "Waiting", status: "queued", started_at: "2026-12-01T00:00:00Z" },
            {
              id: 3,
              name: "Build",
              status: "completed",
              conclusion: "failure",
              started_at: "2026-12-01T00:00:00Z",
              completed_at: "2026-12-01T00:02:00Z",
              steps: [
                { number: 1, name: "Set up job", status: "completed", conclusion: "success" },
                { number: 2, name: "Build", status: "completed", conclusion: "failure" },
              ],
            },
          ],
        }),
        `${WEB}/actions/runs/10`,
      ),
    );
    expect(jobs.map(({ name, status, startedAt }) => [name, status, startedAt])).toEqual([
      ["Test", "skipped", null],
      ["Waiting", "waiting", null],
      ["Build", "failed", "2026-12-01T00:00:00Z"],
    ]);
    expect(jobs[2]).toMatchObject({
      url: `${WEB}/actions/runs/10/job/3`,
      steps: [{ status: "passed" }, { status: "failed" }],
    });
  });
});

describe("reading a log", () => {
  it("ends at the last error, without times, colours or cleanup output", () => {
    const at = "2026-12-01T00:00:00.1234567Z ";
    const log = [
      `${at}##[group]Run tests`,
      `${at}\u001b[31mFAIL\u001b[0m a.test.ts`,
      `${at}##[error]Process completed with exit code 1.`,
      `${at}Post job cleanup.`,
    ].join("\r\n");
    expect(failureLines(`${log}\n`)).toEqual({
      lines: ["Run tests", "FAIL a.test.ts", "Process completed with exit code 1."],
      truncated: false,
    });
  });

  it("keeps a bounded tail", () => {
    const long = failureLines(
      Array.from({ length: 200 }, (_, index) => `${index}${"x".repeat(5_000)}`).join("\n"),
    );
    expect(long.truncated).toBe(true);
    expect(long.lines).toHaveLength(40);
    expect(long.lines.every((line) => line.length <= 1_000)).toBe(true);
  });
});

type Answer = Partial<GitHubRest.GitHubRestResponse>;
const harness = Effect.fnUntraced(function* (
  respond: (
    input: GitHubRest.GitHubRestInput,
  ) => Answer | Effect.Effect<Answer, GitHubRequestPolicy.GitHubApiError>,
  source: "app" | "gh" = "gh",
) {
  const requests: Array<GitHubRest.GitHubRestInput> = [];
  let account = "one";
  const api = yield* GitHubActions.make.pipe(
    Effect.provideService(
      GitHubRest.GitHubRest,
      GitHubRest.GitHubRest.of({
        rest: (input) =>
          Effect.suspend(() => {
            requests.push(input);
            const answer = respond(input);
            return (Effect.isEffect(answer) ? answer : Effect.succeed(answer)).pipe(
              Effect.map((value) => ({
                status: 200,
                headers: {},
                body: "",
                truncated: false,
                invalidUtf8: false,
                ...value,
              })),
            );
          }),
        credential: (_host, options) =>
          Effect.succeed({
            token: Redacted.make(account),
            fingerprint: options?.personal ? "personal" : account,
            source: options?.personal ? ("gh" as const) : source,
          }),
        appCredential: () => Effect.succeedNone,
      }),
    ),
  );
  return { api, requests, switchAccount: () => (account = "two") };
});
const repository = { cwd: "/w", repository: "acme/web", host: "github.com" };
const runsBody = JSON.stringify({ workflow_runs: [runRow()] });

describe("asking GitHub", () => {
  it.effect("revalidates an unchanged list and reports the calls left", () =>
    Effect.gen(function* () {
      const { api, requests, switchAccount } = yield* harness((input) =>
        input.ifNoneMatch === "v1"
          ? {
              status: 304,
              headers: {
                "x-ratelimit-limit": "5000",
                "x-ratelimit-remaining": "4000",
                "x-ratelimit-reset": "1796324159",
              },
            }
          : { headers: { etag: "v1" }, body: runsBody },
      );
      const first = yield* api.list(repository);
      const second = yield* api.list(repository);
      expect(second.runs).toEqual(first.runs);
      expect(second.quota).toEqual({ limit: 5000, remaining: 4000, resetAt: 1796324159000 });
      expect(requests.map(({ path, ifNoneMatch, method }) => [path, ifNoneMatch, method])).toEqual([
        ["repos/acme/web/actions/runs?per_page=30", undefined, undefined],
        ["repos/acme/web/actions/runs?per_page=30", "v1", undefined],
      ]);
      // Another account never sees what the first one's validator held.
      switchAccount();
      yield* api.list(repository);
      expect(requests[2]!.ifNoneMatch).toBeUndefined();
    }),
  );

  it.effect("reads every page of jobs, up to a limit", () =>
    Effect.gen(function* () {
      const { api, requests } = yield* harness(() => ({
        body: JSON.stringify({
          total_count: 1_000,
          jobs: Array.from({ length: 100 }, (_, index) => ({ id: index + 1, status: "queued" })),
        }),
      }));
      const read = yield* api.jobs({ ...repository, runId: 10, attempt: 2 });
      expect(read).toMatchObject({ truncated: true });
      expect(read.jobs).toHaveLength(300);
      expect(requests[0]!.path).toBe(
        "repos/acme/web/actions/runs/10/attempts/2/jobs?per_page=100&page=1",
      );
    }),
  );

  it.effect("reads as the user where the app is not installed", () =>
    Effect.gen(function* () {
      let asked = 0;
      const { api, requests } = yield* harness(
        () =>
          (asked += 1) === 1
            ? Effect.fail(
                new GitHubRequestPolicy.GitHubApiNotFoundError({
                  host: "github.com",
                  operation: "listWorkflowRuns",
                }),
              )
            : { body: runsBody },
        "app",
      );
      expect((yield* api.list(repository)).runs).toHaveLength(1);
      expect(requests).toHaveLength(2);
    }),
  );

  it.effect("sends no request for a name that could leave the repository's path", () =>
    Effect.gen(function* () {
      const { api, requests } = yield* harness(() => ({ body: runsBody }));
      for (const name of ["acme/..", "../user", "acme/web/../x", "acme/we?b", "acme"]) {
        const error = yield* Effect.flip(api.list({ ...repository, repository: name }));
        assert.equal(error.reason, "failed");
      }
      expect(requests).toEqual([]);
    }),
  );

  it.effect("has no log for a deleted one, and passes a rate limit on", () =>
    Effect.gen(function* () {
      const gone = yield* harness(() =>
        Effect.fail(
          new GitHubRequestPolicy.GitHubApiResponseError({
            host: "github.com",
            operation: "readWorkflowJobLog",
            status: 410,
          }),
        ),
      );
      expect(yield* gone.api.jobLog({ ...repository, jobId: 3 })).toEqual({
        lines: null,
        truncated: false,
      });
      const limited = yield* harness(() =>
        Effect.fail(
          new GitHubRequestPolicy.GitHubApiRateLimitError({
            host: "github.com",
            operation: "readWorkflowJobLog",
            retryAt: 5,
          }),
        ),
      );
      expect(yield* Effect.flip(limited.api.jobLog({ ...repository, jobId: 3 }))).toMatchObject({
        reason: "rate-limited",
        retryAt: 5,
      });
    }),
  );
});
