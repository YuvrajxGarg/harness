// @effect-diagnostics nodeBuiltinImport:off - Runs the real script against a fake gh.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { readSourceCommit, sha256File, writeBuildRecord } from "./lib/build-record.ts";

const script = NodePath.resolve(import.meta.dirname, "vzn-release.ts");
const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-release-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const sha = "abc123".padEnd(40, "0");
const otherSha = "def456".padEnd(40, "0");

// Knows one CI run on the checked-out commit. Like GitHub, it hides the run only when a filter in
// the query says something else.
// A release command is logged instead. --upload sees an empty draft; --publish sees the files in
// $DRAFT, with the digests GitHub would report.
const fakeGh = `#!/bin/bash
if [[ "$1" == release ]]; then
  echo "$*" >> "$GH_LOG"
  case "$2" in
    view)
      [[ "$RUN_FLAG" == --upload ]] && { echo '{"isDraft":true,"assets":[]}'; exit 0; }
      cat "$DRAFT/assets.json" ;;
    download)
      while [[ $# -gt 0 ]]; do
        [[ "$1" == --pattern ]] && name="$2"
        [[ "$1" == --dir ]] && dir="$2"
        shift
      done
      cp "$DRAFT/$name" "$dir/" ;;
    edit) exit "\${EDIT_STATUS:-0}" ;;
  esac
  exit 0
fi
query="&\${2#*\\?}&"
for filter in "event=$RUN_EVENT" "branch=$RUN_BRANCH" "head_sha=${sha}"; do
  key="&\${filter%%=*}="
  [[ "$query" == *"$key"* && "$query" != *"&$filter&"* ]] && exit 0
done
[[ -z "$RUN_CONCLUSION" ]] && { echo '{"status":"in_progress","conclusion":null,"url":"u"}'; exit 0; }
echo "{\\"status\\":\\"completed\\",\\"conclusion\\":\\"$RUN_CONCLUSION\\",\\"url\\":\\"u\\"}"
`;

// Answers only for the repository the script is in, like real Git outside a checkout.
const fakeGit = `#!/bin/bash
[[ "$GIT_MODE" == fails || "$PWD" != "$REPO_ROOT" ]] && { echo "not a git repository" >&2; exit 128; }
[[ "$GIT_MODE" == short && "$2" == HEAD ]] && { echo abc123; exit 0; }
[[ "$GIT_MODE" == dirty && "$1" == status ]] && echo " M file"
[[ "$2" == HEAD ]] && echo ${sha}
exit 0
`;

// Any version with a What's new entry.
const version = "0.5.16";
const winFiles = ["latest.yml", `VZN-${version}-x64.exe`, `VZN-${version}-x64.exe.blockmap`];
const macFiles = [
  "latest-mac.yml",
  ...["dmg", "dmg.blockmap", "zip", "zip.blockmap"].map((ext) => `VZN-${version}-arm64.${ext}`),
];

interface Run {
  readonly event: string;
  readonly branch: string;
  readonly conclusion: string;
}
const green: Run = { event: "push", branch: "main", conclusion: "success" };

interface Options {
  /** Changes the files after their records were written. */
  readonly tamper?: (dir: string) => void;
  readonly winCommit?: string;
  readonly git?: "fails" | "short" | "dirty";
  readonly extraAsset?: string;
  readonly editStatus?: number;
}

function release(flag: string, run: Run, options: Options = {}) {
  const bin = NodeFS.mkdtempSync(NodePath.join(root, "bin-"));
  NodeFS.writeFileSync(NodePath.join(bin, "gh"), fakeGh, { mode: 0o755 });
  NodeFS.writeFileSync(NodePath.join(bin, "git"), fakeGit, { mode: 0o755 });
  // --upload reads the Windows build from this folder; --publish sees the same folder as the draft.
  const dir = NodePath.join(bin, "release");
  NodeFS.mkdirSync(dir);
  const builds =
    flag === "--publish"
      ? [
          { platform: "win", names: winFiles },
          { platform: "mac", names: macFiles },
        ]
      : [{ platform: "win", names: winFiles }];
  for (const { platform, names } of builds) {
    const files = names.map((name) => NodePath.join(dir, name));
    for (const file of files) NodeFS.writeFileSync(file, `version: ${version}\n`);
    const commit = platform === "win" ? (options.winCommit ?? sha) : sha;
    writeBuildRecord({ outputDir: dir, platform, commit, files });
  }
  options.tamper?.(dir);
  const names = NodeFS.readdirSync(dir);
  const assets = [...names, ...(options.extraAsset ? [options.extraAsset] : [])].map((name) => ({
    name,
    digest: names.includes(name) ? `sha256:${sha256File(NodePath.join(dir, name))}` : "sha256:0",
  }));
  NodeFS.writeFileSync(
    NodePath.join(dir, "assets.json"),
    JSON.stringify({ isDraft: true, assets }),
  );
  const log = NodePath.join(bin, "gh.log");
  NodeFS.writeFileSync(log, "");
  const result = NodeChildProcess.spawnSync(process.execPath, [script, version, flag], {
    // Not a Git folder: the script must look at its own repository.
    cwd: bin,
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      TMPDIR: bin,
      GH_LOG: log,
      DRAFT: dir,
      REPO_ROOT: NodePath.resolve(import.meta.dirname, ".."),
      GIT_MODE: options.git ?? "",
      EDIT_STATUS: String(options.editStatus ?? 0),
      RUN_FLAG: flag,
      VZN_RELEASE_DIR: dir,
      RUN_EVENT: run.event,
      RUN_BRANCH: run.branch,
      RUN_CONCLUSION: run.conclusion,
    },
  });
  const changes = NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter((call) => /^release (create|upload|edit|delete-asset)/u.test(call));
  return { status: result.status, stderr: result.stderr, changes };
}

const ciCheck = (run: Run) => release("--ci-check", run);

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("vzn-release --ci-check", () => {
  it("accepts a commit whose CI passed on main", () => {
    expect(ciCheck({ event: "push", branch: "main", conclusion: "success" }).status).toBe(0);
  });

  it.each([
    { event: "push", branch: "dev", conclusion: "success" },
    { event: "pull_request", branch: "dev", conclusion: "success" },
    { event: "workflow_dispatch", branch: "main", conclusion: "success" },
  ])("refuses a commit whose only pass is $event on $branch", (run) => {
    const result = ciCheck(run);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Releases come only from main");
    expect(result.stderr).toContain("Starting CI by hand does not count");
  });

  // Any failed job, such as Test server, fails the whole run.
  it("refuses a commit whose run on main failed", () => {
    expect(ciCheck({ event: "push", branch: "main", conclusion: "failure" }).status).toBe(1);
  });
});

describe.skipIf(HostProcess.Platform.defaultValue() === "win32").each(["--upload", "--publish"])(
  "vzn-release %s",
  (flag) => {
    it("works on a commit whose CI passed on main", () => {
      const result = release(flag, green);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      // The last change is the one that matters; the rest of --publish only removes the records.
      expect(result.changes.at(-1)).toMatch(/^release (upload|edit) /u);
    });

    // Builds may start before CI ends, so these two are the gate.
    it.each([
      { event: "push", branch: "main", conclusion: "failure" },
      { event: "push", branch: "main", conclusion: "cancelled" },
      { event: "push", branch: "main", conclusion: "" },
      { event: "push", branch: "dev", conclusion: "success" },
      { event: "workflow_dispatch", branch: "main", conclusion: "success" },
    ])("changes nothing when main's push run is not green: %o", (run) => {
      const result = release(flag, run);
      expect(result.status).toBe(1);
      expect(result.changes).toEqual([]);
    });

    it.each<[string, Options, string]>([
      ["come from another commit", { winCommit: otherSha }, `built from ${otherSha}`],
      [
        "have no record",
        { tamper: (dir) => NodeFS.rmSync(NodePath.join(dir, "build-record-win.json")) },
        "build-record-win.json is missing",
      ],
      [
        "have an unreadable record",
        { tamper: (dir) => NodeFS.writeFileSync(NodePath.join(dir, "build-record-win.json"), "") },
        "build-record-win.json is missing",
      ],
      ...winFiles.map((name): [string, Options, string] => [
        `have another ${name} than the record`,
        { tamper: (dir) => NodeFS.appendFileSync(NodePath.join(dir, name), "older") },
        `does not match ${name}`,
      ]),
    ])("changes nothing when the files %s", (_name, options, reason) => {
      const result = release(flag, green, options);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(reason);
      expect(result.changes).toEqual([]);
    });
  },
);

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("vzn-release", () => {
  it.each(["--ci-check", "--upload", "--publish"])("%s refuses when Git cannot answer", (flag) => {
    for (const git of ["fails", "short", "dirty"] as const) {
      const result = release(flag, green, { git });
      expect(result.status, git).toBe(1);
      expect(result.changes, git).toEqual([]);
    }
  });

  it("uploads the record, and takes it off the draft before publishing", () => {
    const upload = release("--upload", green).changes;
    expect(upload).toHaveLength(1);
    for (const name of [...winFiles, "build-record-win.json"]) {
      expect(upload[0]).toContain(`/${name} `);
    }
    const publish = release("--publish", green).changes;
    expect(publish.map((call) => call.split(" ").slice(1, 4).join(" "))).toEqual([
      `delete-asset v${version} build-record-win.json`,
      `delete-asset v${version} build-record-mac.json`,
      `edit v${version} --repo`,
    ]);
  });

  it("puts the records back on the draft when publishing fails", () => {
    const result = release("--publish", green, { editStatus: 1 });
    expect(result.status).toBe(1);
    expect(result.changes.filter((call) => call.startsWith("release upload"))).toHaveLength(2);
  });

  it("does not publish a draft with a missing or an unchecked file", () => {
    const missing = release("--publish", green, {
      tamper: (dir) => NodeFS.rmSync(NodePath.join(dir, "latest-mac.yml")),
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("is missing:\n  latest-mac.yml");
    const extra = release("--publish", green, { extraAsset: "other.exe" });
    expect(extra.status).toBe(1);
    expect(extra.stderr).toContain("other.exe");
    expect([...missing.changes, ...extra.changes]).toEqual([]);
  });

  it("reads a real checkout's commit, and refuses other folders", () => {
    const repo = NodeFS.mkdtempSync(NodePath.join(root, "repo-"));
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args],
        { cwd: repo, encoding: "utf8" },
      ).trim();
    expect(() => readSourceCommit(repo)).toThrow("Git failed");
    git("init", "-q");
    NodeFS.mkdirSync(NodePath.join(repo, "sub"));
    NodeFS.writeFileSync(NodePath.join(repo, "sub/file"), "1");
    expect(() => readSourceCommit(repo)).toThrow("Git failed");
    git("add", ".");
    git("commit", "-q", "--no-gpg-sign", "-m", "first");
    expect(readSourceCommit(repo)).toBe(git("rev-parse", "HEAD"));
    expect(() => readSourceCommit(NodePath.join(repo, "sub"))).toThrow("not the top");
    NodeFS.writeFileSync(NodePath.join(repo, "sub/file"), "2");
    expect(() => readSourceCommit(repo)).toThrow("uncommitted changes");
  });
});
