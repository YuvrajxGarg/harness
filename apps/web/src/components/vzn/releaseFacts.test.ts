import type { ActionsJob, ActionsRun } from "@t3tools/contracts";
import { decodeLeadCard, type ReleaseCard } from "@t3tools/shared/leadCards";
import { describe, expect, it } from "vite-plus/test";

import { at, job, NOW, run } from "../actions/actionsTestFixtures";
import {
  buildDuration,
  buildsStatus,
  carriedRelease,
  checkRunsToRead,
  mainCheckRuns,
  releaseBuilds,
  releaseChecks,
  releasePhase,
  releaseQuestion,
  releaseSteps,
} from "./releaseFacts";

const SHA = "0917a170".padEnd(40, "0");
const COMMIT = `https://github.com/o/app/commit/${SHA}`;
const card = (over: Partial<ReleaseCard> = {}): ReleaseCard => ({
  type: "release",
  version: "0.5.17",
  state: "progress",
  summary: "Builds next.",
  commit: COMMIT,
  ...over,
});
const build = (over: Partial<NonNullable<ReleaseCard["builds"]>[number]> = {}) => ({
  os: "windows" as const,
  on: "github" as const,
  state: "waiting" as const,
  ...over,
});
const releaseRun = (over: Partial<ActionsRun> = {}) =>
  run({ id: 2, workflowId: 8, workflow: "Release", event: "workflow_dispatch", ...over });
const windows = (over: Partial<ActionsJob> = {}) => job({ name: "Build win-x64", ...over });
const release = (over: object = {}) => ({
  tag: "v0.5.17",
  state: "published" as const,
  url: "https://github.com/o/site/releases/tag/v0.5.17",
  publishedAt: at(0),
  files: ["VZN-arm64.dmg", "VZN-x64.exe"],
  ...over,
});
const jobsIn = (jobs: Record<number, ReadonlyArray<ActionsJob>>) => (of: ActionsRun) =>
  jobs[of.id] ?? null;

describe("what a release card asks GitHub", () => {
  it("takes the commit from the card and the releases from its releases page", () => {
    const history = [
      card({ link: "https://github.com/o/site/releases" }),
      card({ commit: undefined, link: "https://github.com/o/app/actions/runs/5" }),
    ];
    expect(releaseQuestion(history)).toEqual({
      host: "github.com",
      commit: { repository: "o/app", sha: SHA },
      release: { repository: "o/site", version: "0.5.17" },
    });
  });

  it("never mixes two projects that release the same version", () => {
    const other = `https://github.com/o/other/commit/${"b".repeat(40)}`;
    const theirs = card({ commit: other, link: "https://github.com/o/other/releases" });
    expect(releaseQuestion([theirs, card({ builds: [build()] })])).toEqual({
      host: "github.com",
      commit: { repository: "o/app", sha: SHA },
      release: { repository: "o/app", version: "0.5.17" },
    });
    // A card that names only a releases page can't take another project's commit.
    const releasesOnly = card({ commit: undefined, link: "https://github.com/o/site/releases" });
    expect(carriedRelease([card(), releasesOnly])?.commit).toBeUndefined();
    // Nor can one that names nothing, once two projects are in the chat.
    const nothing = card({ commit: undefined, state: "published" });
    expect(releaseQuestion([theirs, card(), nothing])).toBeNull();
    // With one project, the cards that follow it still carry its commit.
    expect(releaseQuestion([card(), nothing])?.commit?.repository).toBe("o/app");
  });

  it("asks for no release when the cards name two releases pages", () => {
    const at = (repository: string) => card({ link: `https://github.com/${repository}/releases` });
    const question = releaseQuestion([at("o/one"), at("o/two"), card({ link: undefined })]);
    expect(question).toEqual({ host: "github.com", commit: { repository: "o/app", sha: SHA } });
  });

  it("asks nothing for a card that names no repository", () => {
    expect(releaseQuestion([card({ commit: undefined })])).toBeNull();
  });

  it("keeps the builds of this commit, not of an earlier one", () => {
    const other = `https://github.com/o/app/commit/${"b".repeat(40)}`;
    const old = card({ commit: other, builds: [build({ state: "built" })] });
    expect(carriedRelease([old, card()])?.builds).toBeUndefined();
    expect(
      carriedRelease([card({ builds: [build({ state: "built" })] }), card({ state: "draft" })]),
    ).toMatchObject({ state: "draft", builds: [{ state: "built" }] });
  });
});

describe("checks of a release", () => {
  it("are main's push runs of the commit and no others", () => {
    const runs = [
      run({ id: 9, event: "pull_request", branch: "dev" }),
      run({ id: 8, event: "push", branch: "dev" }),
      releaseRun({ id: 7 }),
      run({ id: 6, workflowId: 1 }),
      run({ id: 5, workflowId: 1 }),
      run({ id: 4, workflowId: 2 }),
    ];
    expect(mainCheckRuns(runs).map(({ id }) => id)).toEqual([6, 4]);
  });

  it.each([
    ["none", [], {}],
    ["running", [run({ status: "running" })], { 1: [job(), job({ id: 2, status: "running" })] }],
    ["passing", [run()], { 1: [job(), job({ id: 2, status: "skipped" })] }],
    ["failing", [run({ status: "failed" })], { 1: [job({ status: "failed" })] }],
    ["failing", [run({ status: "running" })], { 1: [job({ status: "failed" })] }],
    ["cancelled", [run({ status: "cancelled" })], { 1: [job({ status: "failed" })] }],
    ["unknown", [run({ status: "skipped" })], {}],
    ["running", [run(), run({ id: 2, status: "waiting" })], {}],
  ] as const)("read as %s", (kind, runs, jobs) => {
    expect(releaseChecks(runs, jobsIn(jobs)).kind).toBe(kind);
  });

  it("count every workflow's result, not only the ones whose jobs are read", () => {
    const runs = [1, 2, 3, 4].map((id) => run({ id, workflowId: id }));
    const failed = run({ id: 5, workflowId: 5, status: "failed" });
    const all = mainCheckRuns([...runs, failed]);
    expect(releaseChecks(all, jobsIn({})).kind).toBe("failing");
    expect(checkRunsToRead(all)).toHaveLength(4);
  });

  it("count only once every run's jobs are known", () => {
    const runs = [run(), run({ id: 2, workflowId: 2 })];
    expect(releaseChecks(runs, jobsIn({ 1: [job()] }))).toEqual({ kind: "passing", counts: null });
    expect(releaseChecks(runs, jobsIn({ 1: [job()], 2: [job()] }))).toMatchObject({
      counts: { passed: 2, total: 2 },
    });
  });
});

describe("builds of a release", () => {
  const cases = [
    ["waiting", "waiting"],
    ["running", "building"],
    ["passed", "built"],
    ["failed", "failed"],
    ["cancelled", "cancelled"],
    ["neutral", "waiting"],
  ] as const;
  it.each(cases)("show a %s Windows job as %s, whatever the agent said", (status, state) => {
    const [view] = releaseBuilds(
      card({ builds: [build({ state: "built" })] }),
      [releaseRun()],
      jobsIn({ 2: [windows({ status })] }),
      null,
    );
    // Mac was not reported, so nobody knows about it.
    expect(releaseBuilds(card(), [], jobsIn({}), null)).toEqual([]);
    expect(view).toMatchObject({ os: "mac", state: "waiting", source: "none" });
    const own = releaseBuilds(
      card({ builds: [build({ state: "built" })] }),
      [releaseRun()],
      jobsIn({ 2: [windows({ status })] }),
      null,
    ).find(({ os }) => os === "windows");
    expect(own).toMatchObject({ state, source: "run" });
  });

  it("take the newest run that builds the app, and no checks of main or a pull request", () => {
    const runs = [
      run({ id: 9, event: "push", branch: "main" }),
      run({ id: 8, event: "pull_request" }),
      releaseRun({ id: 3 }),
      releaseRun({ id: 2 }),
    ];
    const jobs = jobsIn({
      9: [windows({ status: "failed" })],
      8: [windows({ status: "failed" })],
      3: [job({ name: "Windows tests", status: "failed" }), job({ name: "Build win-x64" })],
      2: [windows({ status: "failed" })],
    });
    const found = releaseBuilds(card(), runs, jobs, null);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ os: "windows", state: "built", run: { id: 3 } });
  });

  it("never call an older build built while a newer run waits, runs or failed", () => {
    const older = releaseRun({ id: 2 });
    const jobs = { 2: [windows()] };
    const newer = (over: Partial<ActionsRun>, read: Record<number, ReadonlyArray<ActionsJob>>) =>
      releaseBuilds(
        card(),
        [releaseRun({ id: 3, ...over }), older],
        jobsIn({ ...jobs, ...read }),
        null,
      ).find(({ os }) => os === "windows");
    const done = { status: "passed" as const };
    // Jobs not read yet, or not listed yet.
    expect(newer({ status: "running" }, {})).toMatchObject({ state: "waiting", source: "none" });
    expect(newer({ status: "waiting" }, { 3: [] })).toMatchObject({ state: "waiting" });
    expect(newer({ status: "running" }, { 3: [job({ name: "Prepare" })] })).toMatchObject({
      state: "waiting",
    });
    expect(
      newer({ status: "failed" }, { 3: [job({ name: "Prepare", status: "failed" })] }),
    ).toMatchObject({ state: "failed", source: "run", run: { id: 3 } });
    // A newer run that builds only the Mac app says nothing of the Windows one.
    const mac = { 3: [job({ name: "Build mac-arm64", status: "running" })] };
    expect(newer({ status: "running" }, mac)).toMatchObject({ state: "built", run: { id: 2 } });
    expect(newer(done, { 3: [job({ name: "Build win-x64" })] })).toMatchObject({ run: { id: 3 } });
    // Nor a file on the release, while a newer run is under way.
    const file = release({ state: "draft", publishedAt: null });
    const [view] = releaseBuilds(card(), [releaseRun({ status: "running" })], jobsIn({}), file);
    expect(view).toMatchObject({ state: "waiting", source: "none" });
  });

  it("never give a build made on a computer a run's steps or a running time", () => {
    const local = build({ os: "mac", on: "local", state: "building", startedAt: at(-600) });
    const [mac] = releaseBuilds(
      card({ builds: [local] }),
      [releaseRun()],
      jobsIn({ 2: [job({ name: "Build mac-arm64", status: "failed" })] }),
      null,
    );
    expect(mac).toMatchObject({ state: "building", source: "reported", jobs: [] });
    expect(buildDuration(mac!, NOW)).toBeNull();
    const ended = { ...mac!, reported: { ...local, state: "built" as const, endedAt: at(0) } };
    expect(buildDuration(ended, NOW)).toBe(600_000);
  });

  it("count a file on the release as built, but not over a reported failure", () => {
    const views = (state: "building" | "failed") =>
      releaseBuilds(
        card({ builds: [build({ os: "mac", on: "local", state })] }),
        [],
        jobsIn({}),
        release({ state: "draft", publishedAt: null, files: ["VZN.dmg"] }),
      )[0];
    expect(views("building")).toMatchObject({ state: "built", source: "file" });
    expect(views("failed")).toMatchObject({ state: "failed", source: "reported" });
  });

  it("say a run that ended before the build", () => {
    const ended = releaseRun({ status: "failed" });
    const skipped = jobsIn({ 2: [job({ name: "Build", status: "skipped" })] });
    const at = (builds: ReleaseCard["builds"]) =>
      releaseBuilds(card({ builds }), [ended], skipped, null).find(({ os }) => os === "windows");
    expect(at([build()])).toMatchObject({ state: "failed", source: "run", jobs: [] });
    expect(at([build({ os: "mac", on: "local" })])).toMatchObject({ source: "none" });
  });

  it("are green only when GitHub says every one is built", () => {
    const views = (state: "built" | "building") =>
      releaseBuilds(
        card({ builds: [build({ os: "mac", on: "local", state })] }),
        [releaseRun()],
        jobsIn({ 2: [windows()] }),
        null,
      );
    expect(buildsStatus(views("built"))).toBe("said");
    expect(buildsStatus(views("building"))).toBe("now");
  });
});

describe("where a release is", () => {
  const phase = (state: ReleaseCard["state"], found: ReturnType<typeof release> | null) =>
    releasePhase(card({ state }), found, []);

  it("is published as soon as GitHub says so, whatever the card says", () => {
    for (const state of ["progress", "draft", "failed", "published"] as const) {
      expect(phase(state, release())).toEqual({ phase: "published", live: true });
    }
  });

  it("stays the agent's word when GitHub says nothing, and is a draft while GitHub has one", () => {
    expect(phase("published", null)).toEqual({ phase: "published", live: false });
    const draft = release({ state: "draft", publishedAt: null });
    expect(phase("published", draft as never)).toEqual({ phase: "draft", live: true });
  });

  it("is failed while a build GitHub runs has failed", () => {
    const builds = releaseBuilds(
      card(),
      [releaseRun()],
      jobsIn({ 2: [windows({ status: "failed" })] }),
      null,
    );
    expect(releasePhase(card(), null, builds).phase).toBe("build-failed");
  });
});

describe("release steps", () => {
  const steps = [
    { id: "publish", state: "todo" },
    { id: "checks", state: "done" },
    { id: "identity", state: "done" },
    { id: "notes", state: "done" },
  ] as const;
  const none = { phase: "progress" as const, checks: null, builds: [], found: null };

  it("keep their own order and never turn green on the agent's word", () => {
    const read = releaseSteps(card({ steps }), none);
    expect(read.map((step) => [step.id, step.status])).toEqual([
      ["notes", "said"],
      ["checks", "said"],
      ["identity", "said"],
      ["publish", "todo"],
    ]);
  });

  it("follow main's checks over the reported ones", () => {
    const [, checks] = releaseSteps(card({ steps }), {
      ...none,
      checks: { kind: "failing", counts: null, failedName: null },
    });
    expect(checks?.status).toBe("bad");
  });

  it("say when a published release left a step unreported", () => {
    const last = releaseSteps(card({ steps }), { ...none, phase: "published" }).at(-1);
    expect(last).toMatchObject({ id: "publish", notReported: true, status: "todo" });
  });

  it("put the builds after the checks, and draft and publish on GitHub's word", () => {
    const found = release();
    const builds = releaseBuilds(card(), [], jobsIn({}), found);
    const read = releaseSteps(card({ steps }), {
      phase: "published",
      checks: { kind: "none" },
      builds,
      found,
    });
    expect(read.map((step) => [step.id, step.status])).toEqual([
      ["notes", "said"],
      ["checks", "todo"],
      ["builds", "done"],
      ["draft", "done"],
      ["identity", "said"],
      ["publish", "done"],
    ]);
  });
});

describe("the card's new fields", () => {
  const read = (over: object) => decodeLeadCard({ ...card(), ...over }) as ReleaseCard;

  it("keep a card without them as it was", () => {
    expect(read({ commit: undefined })).toMatchObject({ version: "0.5.17" });
  });

  it.each([
    `https://github.com/o/app/commit/${SHA.slice(0, 8)}`,
    `https://github.com/o/app/commit/${SHA.toUpperCase().replace(/0/g, "A")}`,
    `https://evil.example/o/app/commit/${SHA}`,
    `https://github.com/o/../commit/${SHA}`,
    "0917a170",
  ])("drop a commit that is not a whole one on GitHub: %s", (commit) => {
    expect(read({ commit }).commit).toBeUndefined();
  });

  it("drop builds that can't be read, and only the time of one whose time is wrong", () => {
    expect(read({ builds: [build(), build()] }).builds).toBeUndefined();
    expect(read({ builds: [{ ...build(), state: "done" }] }).builds).toBeUndefined();
    expect(read({ builds: [{ ...build(), startedAt: "just now" }] }).builds).toEqual([build()]);
  });
});
