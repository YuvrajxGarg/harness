// @effect-diagnostics nodeBuiltinImport:off - Runs the workflow's real shell step against a fake gh.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { writeBuildRecord } from "./lib/build-record.ts";

const workflowPath = NodePath.resolve(
  import.meta.dirname,
  "../.github/workflows/release-desktop.yml",
);

/** The `run: |` body of the step with this name, dedented. */
function stepScript(workflow: string, stepName: string): string {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`step "${stepName}" not found`);
  const runLine = lines.findIndex((line, index) => index > start && line.trim() === "run: |");
  const body: string[] = [];
  const indent = /^\s*/.exec(lines[runLine + 1] ?? "")?.[0].length ?? 0;
  for (const line of lines.slice(runLine + 1)) {
    if (line.trim() !== "" && (/^\s*/.exec(line)?.[0].length ?? 0) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

// Logs every call and answers like gh for a missing, draft or public release. A created release
// is a draft from then on; FAKE_PUBLISH_DURING_UPLOAD simulates someone publishing mid-upload.
const fakeGh = `#!/bin/bash
echo "$*" >> "$GH_LOG"
state="$(cat "$FAKE_STATE")"
case "$1 $2" in
  "release view")
    case "$state" in
      missing) echo "release not found" >&2; exit 1 ;;
      draft) echo true ;;
      published) echo false ;;
    esac ;;
  "release create") echo draft > "$FAKE_STATE" ;;
  "release upload") [[ -n "$FAKE_PUBLISH_DURING_UPLOAD" ]] && echo published > "$FAKE_STATE" ;;
  "api repos/owner/vzn/commits/v1.2.3")
    if [[ -n "$FAKE_TAG_SHA" ]]; then echo "$FAKE_TAG_SHA"; else echo "not found" >&2; exit 1; fi ;;
esac
exit 0
`;

const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-release-workflow-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

function runStep(
  stepName: string,
  options: {
    readonly release?: "missing" | "draft" | "published";
    readonly tagSha?: string;
    readonly publishDuringUpload?: boolean;
    readonly macSigned?: boolean;
    readonly sourceRepo?: string;
    readonly ref?: string;
    readonly publish?: string;
    readonly recordCommit?: string;
    readonly platforms?: string;
  } = {},
) {
  const dir = NodeFS.mkdtempSync(NodePath.join(root, "run-"));
  NodeFS.mkdirSync(NodePath.join(dir, "bin"));
  NodeFS.writeFileSync(NodePath.join(dir, "bin/gh"), fakeGh, { mode: 0o755 });
  NodeFS.mkdirSync(NodePath.join(dir, "release-publish"));
  NodeFS.writeFileSync(NodePath.join(dir, "release-publish/VZN-1.2.3-arm64.dmg"), "");
  if (options.macSigned) {
    NodeFS.mkdirSync(NodePath.join(dir, "signature"));
    NodeFS.writeFileSync(NodePath.join(dir, "signature/mac-signed"), "signed\n");
  }
  if (options.recordCommit !== undefined) {
    NodeFS.mkdirSync(NodePath.join(dir, "release"));
    const commit = options.recordCommit;
    writeBuildRecord({
      outputDir: NodePath.join(dir, "release"),
      platform: "win",
      commit,
      files: [],
    });
  }
  const state = NodePath.join(dir, "state");
  NodeFS.writeFileSync(state, options.release ?? "missing");
  const outputFile = NodePath.join(dir, "output");
  NodeFS.writeFileSync(outputFile, "");
  const log = NodePath.join(dir, "gh.log");
  const script = stepScript(NodeFS.readFileSync(workflowPath, "utf8"), stepName);
  const result = NodeChildProcess.spawnSync("bash", ["-c", script], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: `${NodePath.join(dir, "bin")}:${process.env.PATH ?? ""}`,
      GH_LOG: log,
      FAKE_STATE: state,
      FAKE_TAG_SHA: options.tagSha ?? "",
      FAKE_PUBLISH_DURING_UPLOAD: options.publishDuringUpload ? "1" : "",
      GITHUB_OUTPUT: outputFile,
      BUILD_PLATFORM: "win",
      EVENT: "workflow_dispatch",
      INPUT_VERSION: "v1.2.3",
      INPUT_PUBLISH: options.publish ?? "",
      INPUT_PLATFORMS: options.platforms ?? "",
      REF: options.ref ?? "refs/heads/main",
      RELEASE_REPO: "owner/vzn",
      VERSION: "1.2.3",
      SOURCE_SHA: "abcdef0123456789",
      // Releases live in the same repository unless a test says otherwise.
      SOURCE_REPO: options.sourceRepo ?? "owner/vzn",
    },
  });
  const calls = NodeFS.existsSync(log) ? NodeFS.readFileSync(log, "utf8").trim().split("\n") : [];
  const outputs = NodeFS.readFileSync(outputFile, "utf8").trim().split("\n");
  const matrix = outputs.find((line) => line.startsWith("matrix="))?.slice("matrix=".length);
  const platforms = (JSON.parse(matrix ?? "[]") as { platform: string }[]).map(
    (entry) => entry.platform,
  );
  return { status: result.status, stdout: result.stdout, calls, outputs, platforms };
}

const runPublish = (
  release: "missing" | "draft" | "published",
  options: {
    readonly tagSha?: string;
    readonly publishDuringUpload?: boolean;
    readonly sourceRepo?: string;
  } = {},
) => runStep("Upload to a draft GitHub release", { release, ...options });

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "release-desktop workflow publish step",
  () => {
    it("refuses to replace the files of a published release", () => {
      const result = runPublish("published");
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("v1.2.3 in owner/vzn is already published");
      expect(result.calls.some((call) => call.startsWith("release upload"))).toBe(false);
      expect(result.calls.some((call) => call.startsWith("release create"))).toBe(false);
    });

    it("adds to an existing draft without overwriting its files", () => {
      const result = runPublish("draft");
      expect(result.status).toBe(0);
      expect(result.calls).toContainEqual(
        "release upload v1.2.3 release-publish/VZN-1.2.3-arm64.dmg --repo owner/vzn",
      );
      expect(result.calls.some((call) => call.includes("--clobber"))).toBe(false);
    });

    it("fails loudly when the draft is published during the upload", () => {
      const result = runPublish("draft", { publishDuringUpload: true });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("was published during the upload");
    });

    it("creates a draft, never a public release, when the tag has none", () => {
      const result = runPublish("missing");
      expect(result.status).toBe(0);
      const create = result.calls.find((call) => call.startsWith("release create v1.2.3"));
      expect(create).toContain("--draft");
      expect(create).toContain("--target abcdef0123456789");
      expect(create).not.toContain("--latest");
      expect(result.calls.some((call) => call.startsWith("release upload"))).toBe(false);
    });

    it("accepts an existing tag only when it points at the built commit", () => {
      expect(runPublish("missing", { tagSha: "abcdef0123456789" }).status).toBe(0);
      const moved = runPublish("missing", { tagSha: "0000000000000000" });
      expect(moved.status).not.toBe(0);
      expect(moved.stdout).toContain("points at 0000000000000000");
      expect(moved.calls.some((call) => call.startsWith("release create"))).toBe(false);
    });

    it("neither targets nor checks the built commit when releases live in another repo", () => {
      // The source commit only exists in the source repo, so a tag in the release repo can never
      // point at it, and --target would fail there.
      const result = runPublish("missing", {
        sourceRepo: "owner/harness",
        tagSha: "0000000000000000",
      });
      expect(result.status).toBe(0);
      const create = result.calls.find((call) => call.startsWith("release create v1.2.3"));
      expect(create).toContain("--draft");
      expect(create).not.toContain("--target");
      expect(result.calls.some((call) => call.startsWith("api repos/owner/vzn/commits"))).toBe(
        false,
      );
    });

    it("refuses to build from anything but main", () => {
      expect(runStep("Require main").status).toBe(0);
      for (const ref of ["refs/heads/dev", "refs/tags/main", "refs/heads/main-2"]) {
        expect(runStep("Require main", { ref }).status, ref).not.toBe(0);
      }
    });

    it("builds what was asked for, and Windows alone only without publishing", () => {
      const all = runStep("Resolve inputs", { publish: "true", platforms: "all" });
      expect(all.status).toBe(0);
      expect(all.outputs).toContain("publish=true");
      expect(all.platforms).toEqual(["mac", "win"]);
      expect(runStep("Resolve inputs", { publish: "false" }).platforms).toEqual(["mac", "win"]);

      const windows = runStep("Resolve inputs", { publish: "false", platforms: "windows" });
      expect(windows.status).toBe(0);
      expect(windows.outputs).toContain("publish=false");
      expect(windows.platforms).toEqual(["win"]);

      const draft = runStep("Resolve inputs", { publish: "true", platforms: "windows" });
      expect(draft.status).not.toBe(0);
      expect(draft.stdout).toContain("needs the Mac build too");
      expect(runStep("Resolve inputs", { publish: "false", platforms: "mac" }).status).not.toBe(0);
    });

    it("collects a build only with a record of the commit it ran on", () => {
      const ok = runStep("Collect release assets", { recordCommit: "abcdef0123456789" });
      expect(ok.status).toBe(0);
      expect(ok.stdout).toContain("build-record-win.json");
      expect(runStep("Collect release assets", { recordCommit: "0000" }).status).not.toBe(0);
      const missing = runStep("Collect release assets");
      expect(missing.status).not.toBe(0);
      expect(missing.stdout).toContain("is missing or names another commit");
    });

    it("refuses to upload unless the Mac build was signed", () => {
      const unsigned = runStep("Require a signed Mac build");
      expect(unsigned.status).not.toBe(0);
      expect(unsigned.stdout).toContain("The Mac build was not signed");
      expect(runStep("Require a signed Mac build", { macSigned: true }).status).toBe(0);
    });
  },
);

describe("release-desktop workflow expressions", () => {
  it("passes values to run scripts through env, never as ${{ }} inside run", () => {
    const workflow = NodeFS.readFileSync(workflowPath, "utf8");
    const names = [...workflow.matchAll(/^\s*- name: (.+)$/gmu)].map((match) => match[1]!.trim());
    const withRun = names.filter((name) => {
      try {
        return stepScript(workflow, name).length > 0;
      } catch {
        return false;
      }
    });
    expect(withRun).toContain("Build desktop artifact");
    for (const name of withRun) {
      expect(stepScript(workflow, name), name).not.toContain("${{");
    }
  });
});

describe("release-desktop workflow jobs", () => {
  const workflow = NodeFS.readFileSync(workflowPath, "utf8");
  const jobBlock = (name: string) => {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    const next = workflow.slice(start + 1).search(/\n {2}[a-z_-]+:\n/u);
    return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
  };

  it("builds only after the main check, and the CI check unless publish is false", () => {
    expect(jobBlock("version")).toMatch(
      /Require main[\s\S]*Resolve inputs[\s\S]*- name: Require green CI\n {8}if: steps\.version\.outputs\.publish != 'false'\n/u,
    );
    expect(jobBlock("publish")).toContain("if: needs.version.outputs.publish == 'true'");
    expect(jobBlock("build")).toContain("include: ${{ fromJSON(needs.version.outputs.matrix) }}");
    expect(jobBlock("build")).toMatch(/^ {4}needs: version$/mu);
  });

  it("never uses Actions caches, which code on dev could have written", () => {
    const setups = workflow.split("uses: ./.github/actions/setup-ci-deps\n").slice(1);
    expect(setups.length).toBeGreaterThan(0);
    for (const setup of setups) {
      expect(setup.split(/\n\n|\n {6}- /u)[0]).toContain('cache: "false"');
    }
    expect(workflow).not.toContain("actions/cache");

    const action = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "../.github/actions/setup-ci-deps/action.yml"),
      "utf8",
    );
    const cacheSteps = action.split(/\n {4}- /u).filter((step) => step.includes("actions/cache"));
    expect(cacheSteps).toHaveLength(6);
    for (const step of cacheSteps) {
      expect(step).toMatch(/\n {6}if: (>-\n {8})?inputs\.cache == 'true' && /u);
    }
  });

  it("grants write access only to the publish job", () => {
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/mu);
    expect(jobBlock("build")).toMatch(/permissions:\n {6}contents: read/u);
    expect(jobBlock("publish")).toMatch(/permissions:\n {6}contents: write/u);
    expect(workflow.match(/contents: write/gu)).toHaveLength(1);
  });
});
