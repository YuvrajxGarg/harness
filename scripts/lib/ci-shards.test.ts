// @effect-diagnostics nodeBuiltinImport:off - runs Vitest discovery against the real checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { describe, expect, it } from "vite-plus/test";

import { shardedTestFiles } from "./sharded-tests.ts";

const root = NodePath.resolve(import.meta.dirname, "../..");
const workflow = NodeFS.readFileSync(NodePath.join(root, ".github/workflows/ci.yml"), "utf8");
const require = NodeModule.createRequire(import.meta.url);

type Package = { name: string; dir: string; hasTest: boolean };
const {
  decide,
  readWorkspace,
}: {
  decide: (
    files: string[],
    packages: Package[],
    full: boolean,
  ) => { outputs: { test_packages: string } };
  readWorkspace: () => Package[];
} = require("../../.github/scripts/ci-changes.cjs");
const vp = NodePath.join(root, "node_modules/vite-plus/bin/vp");

const job = (id: string) => {
  const block = workflow.split(/^(?= {2}[\w-]+:\n)/m).find((part) => part.startsWith(`  ${id}:\n`));
  if (!block) throw new Error(`ci.yml has no ${id} job`);
  return block;
};
const matrix = (block: string, key: string) =>
  new RegExp(`^ {8}${key}: \\[(.*)\\]$`, "m").exec(block)?.[1]?.split(", ");

// Test files in no CI job today. Delete an entry when its file gets a job; don't add one to hide a
// new test.
const UNTESTED_IN_CI = [
  ".github/scripts/check-nightly-release.test.cjs",
  ".github/scripts/mobile-ios-preview-record.test.cjs",
  ".github/scripts/mobile-preview-comment.test.cjs",
  ".github/scripts/relay-state-output.test.cjs",
  ".github/scripts/test-delta.test.cjs",
  ".github/scripts/thread-transfer-report.test.cjs",
  ".github/scripts/vercel-deployment-output.test.cjs",
  ".github/scripts/workflow-credentials.test.cjs",
];

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

// Every test file in the checkout, new ones included, but not ignored build output.
async function testFiles(directory = ""): Promise<string[]> {
  const { stdout } = await execFile(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", directory || "."],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  );
  return [...new Set(stdout.split("\0"))]
    .filter((file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file))
    .filter((file) => NodeFS.existsSync(NodePath.join(root, file)))
    .toSorted();
}

// The test files a package's own test command finds. Only plain `vp test run` commands with these
// options are understood, so a filter that skips tests inside a file fails here.
async function discoveredFiles(directory: string, command: string): Promise<string[]> {
  const options = /^vp test run((?: --passWithNoTests| --(?:config|dir|project) [\w./-]+)*)$/.exec(
    command,
  )?.[1];
  if (options === undefined) throw new Error(`${directory} has an unexpected test: ${command}`);
  const args = options.split(" ").filter((arg) => arg && arg !== "--passWithNoTests");
  const { stdout } = await execFile(
    process.execPath,
    [vp, "test", "list", "--filesOnly", "--json", ...args],
    { cwd: NodePath.join(root, directory), maxBuffer: 64 * 1024 * 1024 },
  );
  const found: Array<{ file: string }> = JSON.parse(stdout.slice(stdout.search(/^\[/m)));
  return found.map(({ file }) => NodePath.relative(root, file).replaceAll("\\", "/"));
}

describe("CI shards", () => {
  it("runs every server test file in exactly one shard", async () => {
    const block = job("test-server-shard");
    const shards = matrix(block, "shard") ?? [];
    const count = shards.length;
    expect(count).toBeGreaterThan(1);
    // The matrix and the --shard argument must agree, or a shard never runs.
    expect(shards).toEqual(Array.from({ length: count }, (_, index) => String(index + 1)));
    expect(block).toContain("          SHARD: ${{ matrix.shard }}\n");
    expect(block).toContain(`run: vp test run --shard="$SHARD/${count}"\n`);

    const picked: string[] = [];
    for (const shard of shards) {
      const files = await shardedTestFiles(NodePath.join(root, "apps/server"), `${shard}/${count}`);
      expect(files.length).toBeGreaterThan(0);
      picked.push(...files.map((file) => NodePath.relative(root, file).replaceAll("\\", "/")));
    }
    expect(picked.toSorted()).toEqual(await testFiles("apps/server"));
  });

  it("runs every web test project in exactly one job", () => {
    const block = job("test-web-project");
    const { scripts } = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, "apps/web/package.json"), "utf8"),
    );
    const projects = [...scripts.test.matchAll(/ --project (\S+)/g)].map((match) => match[1]);
    expect(projects.length).toBeGreaterThan(1);
    // The next test checks that the same command finds every web test file.
    expect(scripts.test).toBe(
      `vp test run --passWithNoTests${projects.map((name) => ` --project ${name}`).join("")}`,
    );
    expect(matrix(block, "project")).toEqual(projects);
    expect(block).toContain("        working-directory: apps/web\n        env:\n");
    expect(block).toContain("          PROJECT: ${{ matrix.project }}\n");
    expect(block).toContain('run: vp test run --project "$PROJECT"\n');
  });

  it("finds every test file with exactly one package's test command", async () => {
    const commands = readWorkspace().flatMap(({ name, dir }) => {
      const manifest = JSON.parse(
        NodeFS.readFileSync(NodePath.join(root, dir, "package.json"), "utf8"),
      );
      const command: string | undefined = manifest.scripts?.test;
      return command && name !== "@t3tools/monorepo" ? [{ dir, command }] : [];
    });
    const found: string[] = [];
    const next = commands.values();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const { dir, command } of next) found.push(...(await discoveredFiles(dir, command)));
      }),
    );
    expect([...found, ...UNTESTED_IN_CI].toSorted()).toEqual(await testFiles());
  });

  it("runs every package's tests in exactly one job", () => {
    const { GROUPS, OWN_JOB, packagesIn } = require("../../.github/scripts/ci-test-groups.cjs");
    expect(matrix(job("test-packages-group"), "group")).toEqual(GROUPS);
    const packages = readWorkspace();
    const tested = packages.filter((pkg) => pkg.hasTest).map((pkg) => pkg.name);
    const grouped = GROUPS.flatMap((group: string) => packagesIn(group, [], packages));
    expect([...grouped, ...tested.filter((name) => OWN_JOB.has(name))].toSorted()).toEqual(
      tested.toSorted(),
    );
    const selected = ["@t3tools/mobile", "@t3tools/shared"];
    expect(GROUPS.flatMap((group: string) => packagesIn(group, selected, packages))).toEqual(
      selected,
    );
  });

  // Any edit to what decides or runs the tests must show up here: a skipped job, a changed
  // condition, a fixed shard. After a deliberate one, run this file with -u and review the diff.
  it("keeps the exact text of every job that decides or runs tests", async () => {
    const [header = "", body = ""] = workflow.split(/^jobs:\n/m);
    const jobs = body.split(/^(?= {2}[\w-]+:$)/m);
    const testJobs = jobs.filter((block) => !block.startsWith("  checks:\n"));
    await expect([header, ...testJobs].join("\n")).toMatchFileSnapshot("./ci-shards.snapshot.txt");
    expect(workflow).not.toMatch(/continue-on-error|\|\| *true/);
  });

  it("prints every package when a change affects everything", async () => {
    const { GROUPS, packagesIn } = require("../../.github/scripts/ci-test-groups.cjs");
    for (const group of GROUPS) {
      const { stdout } = await execFile(
        process.execPath,
        [".github/scripts/ci-test-groups.cjs", group],
        { cwd: root, env: { ...process.env, PACKAGES: "" } },
      );
      expect(stdout.trim().split(" ")).toEqual(packagesIn(group, [], readWorkspace()));
    }
  });

  it("runs on a pull request that changes any package with tests", () => {
    const packages = readWorkspace();
    const missed = packages
      .filter(({ name, hasTest }) => hasTest && name !== "@t3tools/monorepo")
      .filter(({ dir }) => {
        const { outputs } = decide([`${dir}/src/new.test.ts`], packages, false);
        return !outputs.test_packages.split(" ").includes("@t3tools/scripts");
      });
    expect(missed.map(({ name }) => name)).toEqual([]);
  });

  it("trims only pull requests into dev", () => {
    const action = NodeFS.readFileSync(
      NodePath.join(root, ".github/actions/ci-changes/action.yml"),
      "utf8",
    );
    const script = action.split(/^ {6}run: \|\n/m)[1]!.replace(/^ {8}/gm, "");
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-ci-changes-"));
    try {
      // The script's own git and node calls, answered by stand-ins that print node's arguments.
      NodeFS.writeFileSync(NodePath.join(dir, "git"), "#!/bin/sh\n", { mode: 0o755 });
      NodeFS.writeFileSync(NodePath.join(dir, "node"), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
      const run = (EVENT_NAME: string, BASE_REF: string) =>
        NodeChildProcess.execFileSync("bash", ["-c", script], {
          encoding: "utf8",
          env: {
            PATH: `${dir}:${process.env.PATH ?? ""}`,
            RUNNER_TEMP: dir,
            GITHUB_OUTPUT: NodePath.join(dir, "output"),
            BEFORE_SHA: "abc",
            EVENT_NAME,
            BASE_REF,
          },
        });
      expect(run("pull_request", "dev")).not.toContain("--full");
      expect(run("pull_request", "main")).toContain("--full");
      expect(run("push", "")).toContain("--full");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  // GitHub counts a skipped job as passed, so a light run must not use main's check names.
  it("reports Test web and Test server only on a full run", () => {
    const full = "(github.base_ref || github.ref_name) != 'dev'";
    for (const id of ["test-web", "test-server"]) {
      expect(job(id)).toContain(`    if: always() && ${full}\n`);
      expect(job(id)).toMatch(
        /^ {4}name: Test (web|server)\$\{\{ .* == 'dev' && ' \(main only\)' \|\| '' \}\}$/m,
      );
    }
    for (const id of ["test-web-project", "test-server-shard"]) {
      expect(job(id)).toContain(`    if: ${full}\n`);
    }
  });

  // Branch protection requires these by name. A split job must never be able to report one.
  it("keeps the required check names on jobs that cannot be split", () => {
    const named = (name: string) => workflow.split(`\n    name: ${name}\n`).length - 1;
    expect(named("Format, lint, knip, typecheck")).toBe(1);
    expect(named("Test packages")).toBe(1);
    expect(job("checks")).toContain("    name: Format, lint, knip, typecheck\n");
    expect(job("test-packages")).toContain("    name: Test packages\n");
    for (const id of ["checks", "test-packages", "test-web", "test-server"]) {
      expect(job(id)).not.toContain("strategy:");
    }
    expect(job("test-packages-group")).toContain("    name: Test packages part\n");
    expect(job("test-server-shard")).toContain("    name: Test server part\n");
    expect(job("test-web-project")).toContain("    name: Test web part\n");
  });

  it("keeps a full run and a light run under GitHub's 20 jobs at once", () => {
    const parts = (id: string, key: string) => matrix(job(id), key)?.length ?? 0;
    // Plus the checks job.
    const light = parts("test-packages-group", "group") + 1;
    const full = light + parts("test-server-shard", "shard") + parts("test-web-project", "project");
    expect(full + light).toBeLessThanOrEqual(20);
  });
});
