// @effect-diagnostics nodeBuiltinImport:off - Runs the real script against a fake gh.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const script = NodePath.resolve(import.meta.dirname, "vzn-release.ts");
const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-release-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

// Knows one CI run on commit abc123. Like GitHub, it hides the run only when a filter in the query
// says something else.
// A release command is logged instead, and the release is a complete draft.
const fakeGh = `#!/bin/bash
if [[ "$1" == release ]]; then
  echo "$*" >> "$GH_LOG"
  [[ "$2" == view && "$RUN_FLAG" == --upload ]] && { echo '{"isDraft":true,"assets":[]}'; exit 0; }
  names="$(printf '{"name":"%s"},' latest.yml latest-mac.yml VZN-$VERSION-{x64.exe,x64.exe.blockmap,arm64.dmg,arm64.dmg.blockmap,arm64.zip,arm64.zip.blockmap})"
  [[ "$2" == view ]] && echo "{\\"isDraft\\":true,\\"assets\\":[\${names%,}]}"
  exit 0
fi
query="&\${2#*\\?}&"
for filter in "event=$RUN_EVENT" "branch=$RUN_BRANCH" "head_sha=abc123"; do
  key="&\${filter%%=*}="
  [[ "$query" == *"$key"* && "$query" != *"&$filter&"* ]] && exit 0
done
[[ -z "$RUN_CONCLUSION" ]] && { echo '{"status":"in_progress","conclusion":null,"url":"u"}'; exit 0; }
echo "{\\"status\\":\\"completed\\",\\"conclusion\\":\\"$RUN_CONCLUSION\\",\\"url\\":\\"u\\"}"
`;

// Any version with a What's new entry.
const version = "0.5.16";

function release(flag: string, run: { event: string; branch: string; conclusion: string }) {
  const bin = NodeFS.mkdtempSync(NodePath.join(root, "bin-"));
  NodeFS.writeFileSync(NodePath.join(bin, "gh"), fakeGh, { mode: 0o755 });
  NodeFS.writeFileSync(
    NodePath.join(bin, "git"),
    '#!/bin/bash\n[[ "$1" == rev-parse ]] && echo abc123\nexit 0\n',
    { mode: 0o755 },
  );
  const releaseDir = NodePath.join(bin, "release");
  NodeFS.mkdirSync(releaseDir);
  NodeFS.writeFileSync(NodePath.join(releaseDir, "latest.yml"), `version: ${version}\n`);
  for (const name of [`VZN-${version}-x64.exe`, `VZN-${version}-x64.exe.blockmap`]) {
    NodeFS.writeFileSync(NodePath.join(releaseDir, name), "");
  }
  const log = NodePath.join(bin, "gh.log");
  NodeFS.writeFileSync(log, "");
  const result = NodeChildProcess.spawnSync(process.execPath, [script, version, flag], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      GH_LOG: log,
      RUN_FLAG: flag,
      VERSION: version,
      VZN_RELEASE_DIR: releaseDir,
      RUN_EVENT: run.event,
      RUN_BRANCH: run.branch,
      RUN_CONCLUSION: run.conclusion,
    },
  });
  const changes = NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter((call) => /^release (create|upload|edit)/u.test(call));
  return { status: result.status, stderr: result.stderr, changes };
}

const ciCheck = (run: { event: string; branch: string; conclusion: string }) =>
  release("--ci-check", run);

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
      const result = release(flag, { event: "push", branch: "main", conclusion: "success" });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.changes).toHaveLength(1);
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
  },
);
