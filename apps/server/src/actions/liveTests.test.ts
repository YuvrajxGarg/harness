// Real files on disk are what is under test.
// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { afterEach } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { ThreadId } from "@t3tools/contracts";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ActionsService from "./ActionsService.ts";
import { LiveTestFollowers } from "./liveTests.ts";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});
const folder = () => {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-live-tests-"));
  directories.push(directory);
  return directory;
};

const NOW = 1_800_000_000_000;
/** Writes a file dated `NOW`, as the reporter would have just then. */
const write = (path: string, text: string) => {
  NodeFS.writeFileSync(path, text);
  NodeFS.utimesSync(path, NOW / 1_000, NOW / 1_000);
};
const line = (event: object) => `${JSON.stringify(event)}\n`;
const started = (run: string, at = NOW, th = "thread-1") =>
  line({ v: 1, k: "start", r: run, at, th });
/** The reporter names a thread's file after the SHA-256 of its id. */
const fileOf = (threadId: string) =>
  `${NodeCrypto.createHash("sha256").update(threadId).digest("hex").slice(0, 40)}.ndjson`;
const DELEGATED =
  "thread:delegated-task:command%3Amcp%3At3-code%3Adelegate_task%3A0123456789abcdef";
const passed = (run: string, name: string, at = NOW + 500) =>
  line({ k: "test", r: run, i: 0, s: "p", h: name, at });

describe("LiveTestFollowers", () => {
  it("reads only what was added since the last ask", async () => {
    const directory = folder();
    const path = NodePath.join(directory, fileOf("thread-1"));
    NodeFS.writeFileSync(
      path,
      started("a") + line({ k: "file", r: "a", i: 0, f: "src/a.test.ts", n: 2 }),
    );
    const followers = new LiveTestFollowers(directory);
    const first = await followers.read("thread-1", NOW + 1_000);
    expect(first?.runs[0]).toMatchObject({ status: "running", total: 2, passed: 0 });
    const unchanged = await followers.read("thread-1", NOW + 1_000);
    expect(unchanged?.version).toBe(first?.version);
    NodeFS.appendFileSync(path, passed("a", "x"));
    const next = await followers.read("thread-1", NOW + 1_000);
    expect(next?.version).not.toBe(first?.version);
    expect(next?.runs[0]).toMatchObject({ passed: 1, files: [{ results: "p" }] });
  });

  it("starts again when the reporter starts the file again", async () => {
    const directory = folder();
    const path = NodePath.join(directory, fileOf("thread-1"));
    NodeFS.writeFileSync(path, started("a") + passed("a", "x") + passed("a", "y"));
    const followers = new LiveTestFollowers(directory);
    expect((await followers.read("thread-1", NOW))?.runs.map((run) => run.id)).toEqual(["a"]);
    NodeFS.writeFileSync(path, started("b"));
    expect((await followers.read("thread-1", NOW))?.runs.map((run) => run.id)).toEqual(["b"]);
  });

  it("takes in a huge file a chunk per ask, and skips garbage", async () => {
    const directory = folder();
    const path = NodePath.join(directory, fileOf("thread-1"));
    const garbage = `${"{not json".repeat(1_000)}\n`.repeat(200);
    NodeFS.writeFileSync(path, started("a") + garbage + passed("a", "x"));
    const followers = new LiveTestFollowers(directory);
    const first = await followers.read("thread-1", NOW);
    expect(first?.runs[0]?.passed).toBe(0);
    let last = first;
    for (let ask = 0; ask < 10 && last?.runs[0]?.passed === 0; ask++) {
      last = await followers.read("thread-1", NOW);
    }
    expect(last?.runs[0]?.passed).toBe(1);
  });

  it("reads no link, and no file of a name that is not a thread id", async () => {
    const directory = folder();
    const elsewhere = NodePath.join(folder(), "secret.ndjson");
    NodeFS.writeFileSync(elsewhere, started("a"));
    NodeFS.symlinkSync(elsewhere, NodePath.join(directory, fileOf("thread-1")));
    const followers = new LiveTestFollowers(directory);
    expect(await followers.read("thread-1", NOW)).toBe(null);
    expect(await followers.read("../thread-1", NOW)).toBe(null);
    expect(await followers.recentThreadIds(NOW, 10)).toEqual([]);
  });

  it("lists threads with recent tests, newest first, crew threads too", async () => {
    const directory = folder();
    for (const [threadId, age] of [
      ["old", 2 * 24 * 60 * 60],
      [DELEGATED, 10],
      ["newer", 1],
    ] as const) {
      const path = NodePath.join(directory, fileOf(threadId));
      NodeFS.writeFileSync(path, started("a", NOW, threadId));
      const at = new Date(NOW - age * 1_000);
      NodeFS.utimesSync(path, at, at);
    }
    // A file whose first line claims a thread its name is not the hash of is not listed.
    write(NodePath.join(directory, fileOf("liar")), started("a", NOW, "newer"));
    NodeFS.writeFileSync(NodePath.join(directory, "notes.txt"), "");
    expect(await new LiveTestFollowers(directory).recentThreadIds(NOW, 10)).toEqual([
      "newer",
      DELEGATED,
    ]);
  });

  it("reads a crew thread, whose id is no file name", async () => {
    const directory = folder();
    write(NodePath.join(directory, fileOf(DELEGATED)), started("a", NOW, DELEGATED));
    const read = await new LiveTestFollowers(directory).read(DELEGATED, NOW);
    expect(read?.runs.map((run) => run.id)).toEqual(["a"]);
  });
});

describe("ActionsService.tests", () => {
  const withTests = <A, E>(
    directory: string,
    use: Effect.Effect<A, E, ActionsService.ActionsService | SqlClient.SqlClient>,
  ) =>
    use.pipe(
      Effect.provide(
        ActionsService.layerWith({ testEventsDirectory: directory }).pipe(
          Layer.provide(
            Layer.mock(PullRequestService.PullRequestService)({
              workspaceRepositories: Effect.succeed([]),
            }),
          ),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ),
    );

  const insertThread = (id: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (${id}, 'project-web', ${`Title ${id}`}, 'codex', 'full-access', 'default',
          '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z', '{}')
      `;
    });

  it.effect("shows only this install's threads, and skips what the client holds", () => {
    const directory = folder();
    write(NodePath.join(directory, fileOf("mine")), started("a", NOW, "mine") + passed("a", "x"));
    write(NodePath.join(directory, fileOf("theirs")), started("b", NOW, "theirs"));
    return withTests(
      directory,
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW + 1_000);
        yield* insertThread("mine");
        const actions = yield* ActionsService.ActionsService;
        const listed = yield* actions.tests({});
        expect(listed.threads).toHaveLength(1);
        expect(listed.threads[0]).toMatchObject({
          threadId: "mine",
          projectId: "project-web",
          title: "Title mine",
          runs: [{ id: "a", passed: 1 }],
        });
        const again = yield* actions.tests({
          threadIds: [ThreadId.make("mine")],
          known: { mine: listed.threads[0]!.version },
        });
        expect(again.threads[0]?.runs).toBe(null);
      }),
    );
  });

  it.effect("calls a run that went quiet interrupted, as a change", () => {
    const directory = folder();
    write(NodePath.join(directory, fileOf("mine")), started("a", NOW, "mine") + passed("a", "x"));
    return withTests(
      directory,
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW + 1_000);
        yield* insertThread("mine");
        const actions = yield* ActionsService.ActionsService;
        const first = (yield* actions.tests({ threadIds: [ThreadId.make("mine")] })).threads[0]!;
        expect(first.runs?.[0]?.status).toBe("running");
        yield* TestClock.adjust("3 minutes");
        const later = (yield* actions.tests({
          threadIds: [ThreadId.make("mine")],
          known: { mine: first.version },
        })).threads[0]!;
        expect(later.runs?.[0]?.status).toBe("interrupted");
      }),
    );
  });
});
