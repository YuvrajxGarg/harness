// @effect-diagnostics nodeBuiltinImport:off - Shared with vzn-release.ts, which runs before install.
// A build record says which commit a build's files came from: build-desktop-artifact.ts writes it
// next to them and vzn-release.ts refuses files it does not vouch for.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface BuildRecord {
  readonly commit: string;
  /** File name to SHA-256. */
  readonly files: Readonly<Record<string, string>>;
}

export const buildRecordName = (platform: string) => `build-record-${platform}.json`;

const FULL_COMMIT = /^[0-9a-f]{40}$/u;

export class SourceCommitError extends Error {}

/** The commit checked out in `repoRoot`. Throws unless Git answers and no tracked file is changed. */
export function readSourceCommit(repoRoot: string): string {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env;
  const git = (...args: string[]) => {
    const result = NodeChildProcess.spawnSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      env,
    });
    if (result.status !== 0) {
      throw new SourceCommitError(
        `Git failed in ${repoRoot}: git ${args.join(" ")}\n${result.stderr || (result.error?.message ?? "")}`,
      );
    }
    return result.stdout.trim();
  };
  // A copy of the scripts inside some other repository would report that repository's commit.
  if (git("rev-parse", "--show-prefix") !== "") {
    throw new SourceCommitError(`${repoRoot} is not the top of a Git checkout.`);
  }
  if (git("status", "--porcelain", "--untracked-files=no") !== "") {
    throw new SourceCommitError(
      "This checkout has uncommitted changes, so CI never tested this code. Commit and push first.",
    );
  }
  const commit = git("rev-parse", "HEAD");
  if (!FULL_COMMIT.test(commit)) {
    throw new SourceCommitError(`Git did not report a full commit in ${repoRoot}: "${commit}".`);
  }
  return commit;
}

export function sha256File(file: string): string {
  const hash = NodeCrypto.createHash("sha256");
  const buffer = Buffer.alloc(1024 * 1024);
  const fd = NodeFS.openSync(file, "r");
  try {
    for (let read = NodeFS.readSync(fd, buffer); read > 0; read = NodeFS.readSync(fd, buffer)) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    NodeFS.closeSync(fd);
  }
  return hash.digest("hex");
}

/** Records `files` as built from `commit`. Without a commit it only removes an older record. */
export function writeBuildRecord(input: {
  readonly outputDir: string;
  readonly platform: string;
  readonly commit: string | undefined;
  readonly files: ReadonlyArray<string>;
}): void {
  const file = NodePath.join(input.outputDir, buildRecordName(input.platform));
  NodeFS.rmSync(file, { force: true });
  if (input.commit === undefined) return;
  const record: BuildRecord = {
    commit: input.commit,
    files: Object.fromEntries(
      input.files.map((path) => [NodePath.basename(path), sha256File(path)]),
    ),
  };
  NodeFS.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

function readBuildRecord(file: string): BuildRecord | undefined {
  try {
    const record = JSON.parse(NodeFS.readFileSync(file, "utf8")) as BuildRecord;
    const valid = typeof record.commit === "string" && typeof record.files === "object";
    return valid && record.files !== null ? record : undefined;
  } catch {
    return undefined;
  }
}

/** Why these files cannot be released from `commit`, or undefined when they can. */
export function buildRecordProblem(input: {
  readonly recordDir: string;
  readonly platform: string;
  readonly commit: string;
  readonly names: ReadonlyArray<string>;
  readonly hashOf: (name: string) => string | undefined;
}): string | undefined {
  const recordName = buildRecordName(input.platform);
  const record = readBuildRecord(NodePath.join(input.recordDir, recordName));
  if (record === undefined) {
    return `${recordName} is missing or unreadable, so nothing shows which commit the ${input.platform} files came from.`;
  }
  if (!FULL_COMMIT.test(input.commit) || record.commit !== input.commit) {
    return `The ${input.platform} files were built from ${record.commit}, not from ${input.commit}.`;
  }
  const changed = input.names.filter((name) => {
    const recorded = Object.hasOwn(record.files, name) ? record.files[name] : undefined;
    return recorded === undefined || recorded !== input.hashOf(name);
  });
  return changed.length > 0
    ? `${recordName} does not match ${changed.join(", ")}: not from that build.`
    : undefined;
}
