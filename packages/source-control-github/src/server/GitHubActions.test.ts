import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as NodeWorkerThreads from "node:worker_threads";

import * as GitHubActions from "./GitHubActions.ts";
import {
  decodeJobs,
  decodeReleases,
  decodeRuns,
  failureLines,
  testCounts,
  toActionsStatus,
} from "./gitHubActionsJson.ts";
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
  pull_requests: [{ number: 7, head: { sha: SHA }, base: { repo: { id: 1 } } }],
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

  it("drops pull requests of another repository, and ones newer than the run", () => {
    const listed = (head: string, repo: number) =>
      Result.getOrThrow(
        runs(
          runRow({
            pull_requests: [{ number: 7, head: { sha: head }, base: { repo: { id: repo } } }],
          }),
        ),
      )[0]!.pullRequests;
    expect(listed(SHA, 1)).toEqual([7]);
    expect(listed(SHA, 2)).toEqual([]);
    // The branch was used again: GitHub lists its newer pull request on the old run.
    expect(listed("b".repeat(40), 1)).toEqual([]);
  });

  it("fails on an answer that is not a run list", () => {
    expect(Result.isFailure(decodeRuns("<html>", WEB))).toBe(true);
    expect(Result.isFailure(decodeRuns("{}", WEB))).toBe(true);
  });
});

describe("reading releases", () => {
  const row = (over: Readonly<Record<string, unknown>> = {}) => ({
    tag_name: "v1.2.0",
    draft: false,
    published_at: "2026-12-01T00:00:00Z",
    html_url: "javascript:alert(1)",
    assets: [
      { name: "App-arm64.dmg", state: "uploaded" },
      { name: "App\u202e.exe", state: "uploaded" },
      { name: "half.zip", state: "starter" },
    ],
    ...over,
  });
  const read = (...rows: ReadonlyArray<unknown>) =>
    Result.getOrThrow(decodeReleases(JSON.stringify(rows), WEB));

  it("keeps good rows, whole files only, and links of its own", () => {
    expect(read(row(), { tag_name: 4 }, row({ tag_name: "v1 <b>" }))).toEqual([
      {
        tag: "v1.2.0",
        state: "published",
        url: `${WEB}/releases/tag/v1.2.0`,
        publishedAt: "2026-12-01T00:00:00Z",
        files: ["App-arm64.dmg", "App.exe"],
      },
    ]);
  });

  it("never calls a draft, or one without a time, published", () => {
    expect(read(row({ draft: true }))[0]).toMatchObject({ state: "draft", publishedAt: null });
    expect(read(row({ published_at: null }))).toEqual([]);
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

describe("testCounts", () => {
  const at = "2026-12-03T11:23:05.3660481Z ";
  const color = (code: number, text: string) => `\u001b[${code}m${text}\u001b[39m`;

  it("reads Vitest's file lines and summary, as CI prints them", () => {
    const log = [
      `${at}##[group]Run vp test run`,
      `${at} ${color(32, "✓")} ${color(42, " unit ")} src/session-logic.test.ts \u001b[2m(53 tests)\u001b[22m 117ms`,
      `${at}   ${color(32, "✓")} a nested test name 417ms`,
      `${at} ${color(31, "❯")} src/vcs/Git.test.ts (12 tests | 2 failed | 1 skipped) 9ms`,
      `${at} ↓ src/skipped.test.tsx (4 tests | 4 skipped)`,
      `${at}\u001b[2m Test Files \u001b[22m 3 passed (3)`,
      `${at}\u001b[2m      Tests \u001b[22m ${color(32, "61 passed")} | 2 failed | ${color(33, "6 skipped")} (69)`,
    ].join("\r\n");
    expect(testCounts(log)).toEqual({
      files: [
        { name: "src/session-logic.test.ts", tests: 53, failed: 0, skipped: 0 },
        { name: "src/vcs/Git.test.ts", tests: 12, failed: 2, skipped: 1 },
        { name: "src/skipped.test.tsx", tests: 4, failed: 0, skipped: 4 },
      ],
      summary: { passed: 61, failed: 2, skipped: 6 },
      truncated: false,
    });
  });

  it("has none for a log in another format, or one with no tests", () => {
    expect(
      testCounts(`${at}Building...\n${at}PASS src/a.test.js\n${at}Tests: 3 passed, 3 total`),
    ).toBe(null);
    expect(testCounts("")).toBe(null);
  });

  it("keeps a bounded list, and never a path outside the line", () => {
    const counts = testCounts(`${at} ✓ src/a.test.ts (3 tests) 5ms\n`.repeat(5_000));
    expect(counts?.files).toHaveLength(3_000);
    expect(counts?.truncated).toBe(true);
    expect(testCounts(`${at} ✓ src/\u202ea.test.ts (1 test) 1ms`)?.files[0]?.name).toBe(
      "src/a.test.ts",
    );
  });
});

// Each of these took quadratic time once, from seconds to hours, and held up the whole server. Run
// in a worker that is stopped, so a slow version fails here instead of hanging the tests.
describe("hostile text", () => {
  const ESC = "\u001b";
  it.each([
    ["unfinished sequences on one line", "log", `${`${ESC}]a`.repeat(350_000)}\n##[error]x`],
    ["unfinished sequences on many lines", "log", `${`${ESC}]a`.repeat(20_000)}\n`.repeat(39)],
    ["error marks inside one line", "log", "x##[error]".repeat(1_000_000)],
    ["sequences with no end", "log", `${ESC}[`.repeat(500_000)],
    ["one long digit sequence", "log", `${ESC}[${"1".repeat(1_000_000)}`],
    ["empty lines", "log", "\n".repeat(1_000_000)],
    [
      "test lines of many marks",
      "counts",
      ` ✓ ${"a".repeat(299)}(${"1 tests | ".repeat(12)})\n`.repeat(40_000),
    ],
    ["one test line with no end", "counts", ` ✓ x.test.ts (${"1 tests|".repeat(2_000_000)}`],
    ["summaries of many spaces", "counts", `Tests${" ".repeat(4_000)}x\n`.repeat(4_000)],
    ["a run title", "title", `${ESC}]a`.repeat(350_000)],
    ["a job name", "job", `a${" ".repeat(1_000_000)}b`],
  ])("reads %s at once", async (_name, kind, text) => {
    expect(await finishesInWorker(kind, text)).toBe(true);
  });

  // Processor time, so a busy machine does not matter.
  it("reads job names of many marks in time that grows with their length", () => {
    const jobs = Array.from({ length: 10_000 }, (_, index) => ({
      id: index + 1,
      name: `${"(".repeat(1_199)}x`,
    }));
    const raw = JSON.stringify({ total_count: jobs.length, jobs });
    const start = process.threadCpuUsage();
    assert.isTrue(Result.isSuccess(decodeJobs(raw, "")));
    const used = process.threadCpuUsage(start);
    assert.isBelow(used.user + used.system, 5_000_000);
  });

  it("still removes whole sequences", () => {
    const line = `${ESC}]8;;https://x.example\u0007link${ESC}]8;;${ESC}\\ ${ESC}[1;31mred${ESC}[0m \u009b2Kok`;
    expect(failureLines(line).lines).toEqual(["link red ok"]);
  });
});

function finishesInWorker(kind: string, text: string): Promise<boolean> {
  const worker = new NodeWorkerThreads.Worker(
    `const { workerData } = require("node:worker_threads");
     const { kind, text, module } = workerData;
     import(module).then((json) => {
       if (kind === "log") json.failureLines(text);
       else if (kind === "counts") json.testCounts(text);
       else if (kind === "title") json.decodeRuns(JSON.stringify({ workflow_runs: [{
         id: 1, head_sha: "x", created_at: "2026-12-01T00:00:00Z", display_title: text }] }), "");
       else json.decodeJobs(JSON.stringify({ total_count: 1, jobs: [{ id: 1, name: text }] }), "");
       process.exit(0);
     });`,
    {
      eval: true,
      workerData: { kind, text, module: new URL("./gitHubActionsJson.ts", import.meta.url).href },
    },
  );
  const stop = AbortSignal.timeout(4_000);
  return new Promise((resolve, reject) => {
    stop.addEventListener("abort", () => {
      resolve(false);
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => resolve(code === 0));
  });
}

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
          Effect.sync(() => ({
            token: Redacted.make(account),
            fingerprint: options?.personal
              ? `personal-${account}`
              : source === "app"
                ? "app"
                : account,
            source: options?.personal ? ("gh" as const) : source,
          })),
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

  it.effect("asks again before showing a log it holds, and shows none once access is lost", () =>
    Effect.gen(function* () {
      let allowed = true;
      const refused = new GitHubRequestPolicy.GitHubApiNotFoundError({
        host: "github.com",
        operation: "readWorkflowJobLog",
      });
      const { api, requests } = yield* harness((input) =>
        !allowed
          ? Effect.fail(refused)
          : input.path.endsWith("/logs")
            ? { body: "private\n" }
            : input.ifNoneMatch === "v1"
              ? { status: 304 }
              : { headers: { etag: "v1" }, body: "{}" },
      );
      const job = { ...repository, jobId: 3 };
      const job3 = "repos/acme/web/actions/jobs/3";
      yield* api.jobLog(job);
      expect((yield* api.jobLog(job)).lines).toEqual(["private"]);
      // The log itself is read once; asking again is a free 304.
      expect(requests.map(({ path, ifNoneMatch }) => [path, ifNoneMatch])).toEqual([
        [job3, undefined],
        [`${job3}/logs`, undefined],
        [job3, "v1"],
      ]);
      allowed = false;
      expect(yield* Effect.flip(api.jobLog(job))).toMatchObject({ reason: "not-found" });
    }),
  );

  it.effect("keeps the user's own account apart behind one app sign-in", () =>
    Effect.gen(function* () {
      // The app is refused everywhere; only the first personal account may read.
      let fingerprint: string | undefined;
      let logs = 0;
      const { api, switchAccount } = yield* harness((input) => {
        const refuse = Effect.fail(
          new GitHubRequestPolicy.GitHubApiNotFoundError({
            host: "github.com",
            operation: "readWorkflowJobLog",
          }),
        );
        return Effect.gen(function* () {
          const pinned = yield* GitHubRequestPolicy.PinnedGitHubCredential;
          fingerprint = pinned?.credentialFingerprint;
          if (fingerprint !== "personal-one") return yield* refuse;
          if (input.path.endsWith("/logs")) logs += 1;
          return { body: input.path.endsWith("/logs") ? "private" : "{}" };
        });
      }, "app");
      const job = { ...repository, jobId: 3 };
      const before = yield* api.identity(repository);
      expect((yield* api.jobLog(job)).lines).toEqual(["private"]);
      switchAccount();
      expect(yield* api.identity(repository)).not.toBe(before);
      expect(yield* Effect.flip(api.jobLog(job))).toMatchObject({ reason: "not-found" });
      expect(fingerprint).toBe("personal-two");
      expect(logs).toBe(1);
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

  it.effect("reads one commit's runs and the releases, unchanged ones free", () =>
    Effect.gen(function* () {
      const { api, requests } = yield* harness((input) => ({
        status: input.ifNoneMatch === undefined ? 200 : 304,
        body: input.path.includes("/releases") ? "[]" : runsBody,
        headers: { etag: '"one"' },
      }));
      const commit = { ...repository, sha: SHA };
      const first = yield* api.listOfCommit(commit);
      expect(yield* api.listOfCommit(commit)).toMatchObject({ runs: first.runs });
      expect((yield* api.releases(repository)).releases).toEqual([]);
      expect(requests.map(({ path }) => path)).toEqual([
        `repos/acme/web/actions/runs?head_sha=${SHA}&per_page=50`,
        `repos/acme/web/actions/runs?head_sha=${SHA}&per_page=50`,
        "repos/acme/web/releases?per_page=20",
      ]);
      expect(requests[1]!.ifNoneMatch).toBe('"one"');
      for (const sha of ["abc", `${SHA}&per_page=1`, ""]) {
        const error = yield* Effect.flip(api.listOfCommit({ ...repository, sha }));
        assert.equal(error.reason, "failed");
      }
      expect(requests).toHaveLength(3);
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
      const gone = yield* harness((input) =>
        input.path.endsWith("/logs")
          ? Effect.fail(
              new GitHubRequestPolicy.GitHubApiResponseError({
                host: "github.com",
                operation: "readWorkflowJobLog",
                status: 410,
              }),
            )
          : { body: "{}" },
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

describe("rerun and cancel", () => {
  const writable = JSON.stringify({ permissions: { pull: true, push: true } });
  const readOnly = JSON.stringify({ permissions: { pull: true, push: false } });
  const runState = (over: Readonly<Record<string, unknown>> = {}) =>
    JSON.stringify(runRow({ status: "completed", conclusion: "failure", ...over }));
  const run = { ...repository, runId: 10, attempt: 2 };

  it.effect("sees write access only where GitHub says push", () =>
    Effect.gen(function* () {
      const yes = yield* harness(() => ({ body: writable }));
      expect((yield* yes.api.access!(repository)).canControlRuns).toBe(true);
      expect(yes.requests.map(({ path, method }) => [path, method])).toEqual([
        ["repos/acme/web", undefined],
      ]);
      const no = yield* harness(() => ({ body: readOnly }));
      expect((yield* no.api.access!(repository)).canControlRuns).toBe(false);
      const none = yield* harness(() => ({ body: "{}" }));
      expect((yield* none.api.access!(repository)).canControlRuns).toBe(false);
    }),
  );

  it.effect("asks as the user when the app sign-in may not write", () =>
    Effect.gen(function* () {
      const { api } = yield* harness(
        () =>
          Effect.gen(function* () {
            const pinned = yield* GitHubRequestPolicy.PinnedGitHubCredential;
            return {
              body: pinned?.credentialFingerprint === "app" ? readOnly : writable,
            };
          }),
        "app",
      );
      expect((yield* api.access!(repository)).canControlRuns).toBe(true);
    }),
  );

  it.effect("posts the one control asked for, as the account that may write", () =>
    Effect.gen(function* () {
      const posted: Array<string | undefined> = [];
      const { api, requests } = yield* harness((input) =>
        Effect.gen(function* () {
          if (input.method === "POST") {
            posted.push((yield* GitHubRequestPolicy.PinnedGitHubCredential)?.credentialFingerprint);
            return { status: 201 };
          }
          return { body: input.path === "repos/acme/web" ? writable : runState() };
        }),
      );
      yield* api.control!({ ...run, control: "rerun-failed" });
      yield* api.control!({ ...run, control: "rerun" });
      expect(requests.filter(({ method }) => method === "POST").map(({ path }) => path)).toEqual([
        "repos/acme/web/actions/runs/10/rerun-failed-jobs",
        "repos/acme/web/actions/runs/10/rerun",
      ]);
      expect(posted).toEqual(["one", "one"]);
    }),
  );

  it.effect("changes nothing without write access", () =>
    Effect.gen(function* () {
      const { api, requests } = yield* harness(() => ({ body: readOnly }));
      const error = yield* Effect.flip(api.control!({ ...run, control: "cancel" }));
      expect(error.reason).toBe("forbidden");
      expect(requests.some(({ method }) => method === "POST")).toBe(false);
    }),
  );

  it.effect("changes nothing when the run moved on since the person looked", () =>
    Effect.gen(function* () {
      for (const [over, control] of [
        [{ run_attempt: 3 }, "rerun"],
        [{}, "cancel"],
        [{ status: "in_progress", conclusion: null }, "rerun"],
        [{ conclusion: "success" }, "rerun-failed"],
      ] as const) {
        const { api, requests } = yield* harness((input) => ({
          body: input.path === "repos/acme/web" ? writable : runState(over),
        }));
        const error = yield* Effect.flip(api.control!({ ...run, control }));
        expect(error.detail).toContain("Nothing was changed.");
        expect(requests.some(({ method }) => method === "POST")).toBe(false);
      }
    }),
  );

  it("fits each control only to the states it belongs to", () => {
    const fits = (control: "rerun" | "rerun-failed" | "cancel", status: string) =>
      GitHubActions.controlRefusal({ attempt: 1, control }, { attempt: 1, status }) === null;
    expect(fits("cancel", "running")).toBe(true);
    expect(fits("cancel", "waiting")).toBe(true);
    expect(fits("cancel", "failed")).toBe(false);
    expect(fits("rerun", "passed")).toBe(true);
    expect(fits("rerun", "cancelled")).toBe(true);
    expect(fits("rerun", "running")).toBe(false);
    expect(fits("rerun-failed", "failed")).toBe(true);
    expect(fits("rerun-failed", "cancelled")).toBe(true);
    expect(fits("rerun-failed", "passed")).toBe(false);
  });
});
