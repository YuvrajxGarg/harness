// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Usage: node scripts/vzn-release.ts <version> [--upload | --publish | --ci-check]. No flag is a dry run.
// --upload sends this machine's build to a draft release; run it on the Mac and on Windows.
// --publish makes the draft public once both are on it. Drafts are invisible to installed apps.
// --upload and --publish need main's CI to have passed on this checkout's commit, and the build
// records to show that every file came from it. Building needs neither.
// --ci-check runs only that check.
// Releases go dev -> main -> here: docs/operations/07_vzn-release.md.
// Notes come from the What's new entry for the version. To pull a bad release: docs/operations/06_vzn-release-rollback.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  buildRecordName,
  buildRecordProblem,
  readSourceCommit,
  sha256File,
} from "./lib/build-record.ts";

const repo = process.env.VZN_RELEASE_REPO ?? "YuvrajxGarg/vzn";
const releaseDir = NodePath.resolve(process.env.VZN_RELEASE_DIR ?? "release");
const args = process.argv.slice(2);
const version = args.find((arg) => !arg.startsWith("--"))?.replace(/^v/, "");
const upload = args.includes("--upload");
const publish = args.includes("--publish");
const ciCheckOnly = args.includes("--ci-check");
// CI runs where the source lives, which is not where releases are hosted.
const sourceRepo = process.env.VZN_SOURCE_REPO ?? "YuvrajxGarg/harness";

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: node scripts/vzn-release.ts <version like 0.4.0> [--upload | --publish]");
  process.exit(1);
}
const tag = `v${version}`;

// The updater reads latest.yml (Windows) and latest-mac.yml (Mac); the installers and
// blockmaps they name must sit next to them in the same release.
const required = {
  win: ["latest.yml", `VZN-${version}-x64.exe`, `VZN-${version}-x64.exe.blockmap`],
  mac: [
    "latest-mac.yml",
    `VZN-${version}-arm64.dmg`,
    `VZN-${version}-arm64.dmg.blockmap`,
    `VZN-${version}-arm64.zip`,
    `VZN-${version}-arm64.zip.blockmap`,
  ],
};

function gh(ghArgs: string[], options: { allowFailure?: boolean } = {}) {
  const result = NodeChildProcess.spawnSync("gh", ghArgs, { encoding: "utf8" });
  if (result.status !== 0 && !options.allowFailure) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status ?? 1);
  }
  return result;
}

function readRelease() {
  const result = gh(["release", "view", tag, "--repo", repo, "--json", "isDraft,assets"], {
    allowFailure: true,
  });
  if (result.status !== 0) return null;
  const parsed = JSON.parse(result.stdout) as {
    isDraft: boolean;
    assets: { name: string; digest?: string | null }[];
  };
  return {
    isDraft: parsed.isDraft,
    // GitHub's own "sha256:<hex>" of each uploaded file.
    assets: new Map(parsed.assets.map((asset) => [asset.name, asset.digest ?? undefined])),
  };
}

function localFiles() {
  if (!NodeFS.existsSync(releaseDir)) return [];
  return NodeFS.readdirSync(releaseDir).filter(
    (name) =>
      (name === "latest.yml" || name === "latest-mac.yml" || name.startsWith(`VZN-${version}-`)) &&
      /\.(yml|exe|dmg|zip|blockmap)$/.test(name),
  );
}

function feedVersion(file: string) {
  const match = /^version:\s*(\S+)/m.exec(NodeFS.readFileSync(file, "utf8"));
  return match?.[1];
}

// A release is only as good as the commit it was built from, so that commit must be the one CI
// tested: committed, merged to main, and with every CI job finished and passing. It is the commit of
// the checkout this script sits in, whatever folder it is started from.
function checkedOutCommit() {
  try {
    return readSourceCommit(NodePath.resolve(import.meta.dirname, ".."));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

function requireGreenCi(sha: string) {
  // Only CI's own runs count: this release's workflow also runs on the commit. And only its runs
  // for a push to main: dev's are light, and a commit that was never main's head has none.
  const result = gh(
    [
      "api",
      `repos/${sourceRepo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&branch=main&per_page=1`,
      "--jq",
      ".workflow_runs[0] // empty | {status, conclusion, url: .html_url}",
    ],
    { allowFailure: true },
  );
  if (result.status !== 0) {
    console.error(`Could not read CI for ${sha} on ${sourceRepo}.\n${result.stderr}`);
    process.exit(1);
  }
  const run = JSON.parse(result.stdout || "null") as {
    status: string;
    conclusion: string | null;
    url: string;
  } | null;
  if (run === null) {
    console.error(
      `CI has not run for main on ${sha} on ${sourceRepo}. Releases come only from main: merge into main, check out that commit and wait for CI. Starting CI by hand does not count. If the merge started no run (for example its message had [skip ci]), merge a new pull request into main and build from that commit.`,
    );
    process.exit(1);
  }
  if (run.status !== "completed" || run.conclusion !== "success") {
    console.error(
      `CI is ${run.conclusion ?? run.status} on ${sha}: ${run.url}\nRelease from a commit whose CI passed. Wait if it is running; if it failed, you can re-run that same run.`,
    );
    process.exit(1);
  }
  console.log(`CI passed on ${sha.slice(0, 7)}: ${run.url}`);
}

// Installed apps show these notes in their update prompt, so they come from the same entry as the
// app's What's new tour. A release without one has nothing to tell people, so it stops here.
async function releaseNotes() {
  const file = NodePath.join(
    import.meta.dirname,
    "../apps/web/src/components/vzn/whatsNew/releases.ts",
  );
  const { WHATS_NEW_RELEASES } = (await import(NodeURL.pathToFileURL(file).href)) as {
    WHATS_NEW_RELEASES: ReadonlyArray<{
      version: string;
      steps: ReadonlyArray<{ title: string; body: string }>;
    }>;
  };
  const entry = WHATS_NEW_RELEASES.find((release) => release.version === version);
  if (entry === undefined || entry.steps.length === 0) {
    console.error(
      `No What's new entry for ${version}. Add one to apps/web/src/components/vzn/whatsNew/releases.ts; it becomes the release notes.`,
    );
    process.exit(1);
  }
  return entry.steps.map((step) => `- **${step.title}.** ${step.body}`).join("\n");
}

const sha = checkedOutCommit();

if (ciCheckOnly) {
  requireGreenCi(sha);
  process.exit(0);
}

if (publish) {
  const release = readRelease();
  if (!release) {
    console.error(`No release ${tag} on ${repo}. Run --upload on each machine first.`);
    process.exit(1);
  }
  if (!release.isDraft) {
    console.log(`${tag} is already public.`);
    process.exit(0);
  }
  const missing = [...required.win, ...required.mac].filter((name) => !release.assets.has(name));
  if (missing.length > 0) {
    console.error(`${tag} is missing:\n  ${missing.join("\n  ")}`);
    process.exit(1);
  }
  requireGreenCi(sha);
  // Drafts made by the CI workflow carry a placeholder, so publishing sets the real notes.
  const notes = await releaseNotes();
  // The draft may hold files from another commit, so check the records uploaded with them.
  const recordDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-records-"));
  for (const [platform, names] of Object.entries(required)) {
    if (release.assets.has(buildRecordName(platform))) {
      gh([
        "release",
        "download",
        tag,
        "--repo",
        repo,
        "--pattern",
        buildRecordName(platform),
        "--dir",
        recordDir,
      ]);
    }
    const problem = buildRecordProblem({
      recordDir,
      platform,
      commit: sha,
      names,
      hashOf: (name) => release.assets.get(name)?.replace(/^sha256:/u, ""),
    });
    if (problem !== undefined) {
      console.error(`Not publishing ${tag}. ${problem}`);
      process.exit(1);
    }
  }
  const records = Object.keys(required).map(buildRecordName);
  const known = new Set([...required.win, ...required.mac, ...records]);
  const extra = [...release.assets.keys()].filter((name) => !known.has(name));
  if (extra.length > 0) {
    console.error(`Not publishing ${tag}. It has files nobody checked: ${extra.join(", ")}.`);
    process.exit(1);
  }
  // The records are only for this check. If publishing fails, put them back so it can be retried.
  const edits = [
    ...records.map((name) => ["release", "delete-asset", tag, name, "--repo", repo, "--yes"]),
    ["release", "edit", tag, "--repo", repo, "--notes", notes, "--draft=false", "--latest"],
  ];
  for (const edit of edits) {
    const result = gh(edit, { allowFailure: true });
    if (result.status === 0) continue;
    console.error(result.stderr || result.stdout);
    // A failed call can still have published, and a public release is never touched.
    for (const name of readRelease()?.isDraft ? records : []) {
      gh(["release", "upload", tag, NodePath.join(recordDir, name), "--repo", repo], {
        allowFailure: true,
      });
    }
    console.error(`Publishing ${tag} failed. Its build records are kept in ${recordDir}.`);
    process.exit(1);
  }
  NodeFS.rmSync(recordDir, { recursive: true, force: true });
  console.log(`Published ${tag}: https://github.com/${repo}/releases/tag/${tag}`);
  process.exit(0);
}

const files = localFiles();
for (const feed of ["latest.yml", "latest-mac.yml"]) {
  if (!files.includes(feed)) continue;
  const found = feedVersion(NodePath.join(releaseDir, feed));
  if (found !== version) {
    console.error(`${feed} in ${releaseDir} is for ${found}, not ${version}. Rebuild first.`);
    process.exit(1);
  }
}
const platforms = (Object.keys(required) as Array<keyof typeof required>).filter((platform) =>
  required[platform].every((name) => files.includes(name)),
);
if (platforms.length === 0) {
  console.error(`No complete ${version} build in ${releaseDir}. Expected one of:`);
  for (const [platform, names] of Object.entries(required)) {
    console.error(`  ${platform}: ${names.join(", ")}`);
  }
  process.exit(1);
}
// Installed Macs only accept an update signed by the same certificate as themselves (Squirrel.Mac
// checks the designated requirement), and an ad-hoc app can never be updated at all.
const macSignIdentity = process.env.VZN_MAC_SIGN_IDENTITY?.trim() || "VZN Local Signing";
function verifyMacSignature(zipName: string) {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node release script, not Effect code
  if (NodeOS.platform() !== "darwin") {
    console.error(`Check ${zipName} on the Mac: only macOS can verify its signature.`);
    process.exit(1);
  }
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-sig-"));
  try {
    const run = (command: string, commandArgs: string[]) =>
      NodeChildProcess.spawnSync(command, commandArgs, { encoding: "utf8" });
    const unzip = run("ditto", ["-x", "-k", NodePath.join(releaseDir, zipName), dir]);
    const app = NodePath.join(dir, "VZN.app");
    if (unzip.status !== 0 || !NodeFS.existsSync(app)) {
      console.error(`Could not unpack VZN.app from ${zipName}.\n${unzip.stderr}`);
      process.exit(1);
    }
    const identity = run(process.execPath, [
      NodePath.join(import.meta.dirname, "verify-desktop-identity.ts"),
      app,
      "--commit",
      sha,
    ]);
    if (identity.status !== 0) {
      console.error(`${zipName} cannot be released: ${identity.stderr.trim()}`);
      process.exit(1);
    }
    const details = run("codesign", ["-dvv", app]).stderr;
    const verify = run("codesign", ["--verify", "--deep", "--strict", app]);
    const problems = [
      /Signature=adhoc/.test(details) ? "it is ad-hoc signed" : null,
      details.includes(`Authority=${macSignIdentity}`)
        ? null
        : `it is not signed by "${macSignIdentity}"`,
      verify.status === 0 ? null : `codesign --verify failed: ${verify.stderr.trim()}`,
    ].filter((problem) => problem !== null);
    if (problems.length > 0) {
      console.error(
        `${zipName} would break Mac auto-updates: ${problems.join("; ")}.\n` +
          "Rebuild with `pnpm run dist:vzn:mac` (signs with the VZN certificate), then try again.",
      );
      process.exit(1);
    }
    console.log(`${zipName} is signed by "${macSignIdentity}".`);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}
const notes = await releaseNotes();
if (platforms.includes("mac")) verifyMacSignature(`VZN-${version}-arm64.zip`);
for (const platform of platforms) {
  const problem = buildRecordProblem({
    recordDir: releaseDir,
    platform,
    commit: sha,
    names: required[platform],
    hashOf: (name) => sha256File(NodePath.join(releaseDir, name)),
  });
  if (problem !== undefined) {
    console.error(`${problem}\nRebuild the ${platform} files from this commit.`);
    process.exit(1);
  }
}
requireGreenCi(sha);

// --publish checks the records again, then takes them off the draft.
const toUpload = platforms.flatMap((platform) => [
  ...required[platform],
  buildRecordName(platform),
]);

console.log(`${tag} → ${repo} (${platforms.join(" + ")} from ${releaseDir})`);
for (const name of toUpload) console.log(`  ${name}`);

console.log(`\nRelease notes:\n${notes}`);

if (!upload) {
  console.log("\nDry run. Add --upload to send these to a draft release.");
  process.exit(0);
}

const existing = readRelease();
const paths = toUpload.map((name) => NodePath.join(releaseDir, name));
if (!existing) {
  gh([
    "release",
    "create",
    tag,
    ...paths,
    "--repo",
    repo,
    "--draft",
    "--title",
    `VZN ${version}`,
    "--notes",
    notes,
  ]);
} else {
  if (!existing.isDraft) {
    console.error(`${tag} is already public; not replacing its files. Bump the version instead.`);
    process.exit(1);
  }
  // No --clobber: the draft could be published between the check above and the upload, and a
  // clobbering upload would then swap a live release's files. A file already on the draft must
  // be removed from it by hand (gh release delete-asset) before uploading again.
  const present = toUpload.filter((name) => existing.assets.has(name));
  if (present.length > 0) {
    console.error(
      `Draft ${tag} already has ${present.join(", ")}. Delete them from the draft first, then upload again.`,
    );
    process.exit(1);
  }
  gh(["release", "upload", tag, ...paths, "--repo", repo]);
}

const after = readRelease();
if (!after?.isDraft) {
  console.error(
    `::error:: ${tag} was published while uploading. Check its files on ${repo} by hand now.`,
  );
  process.exit(1);
}
const waiting = Object.entries(required)
  .filter(([, names]) => !names.every((name) => after?.assets.has(name)))
  .map(([platform]) => platform);
console.log(
  waiting.length > 0
    ? `Uploaded to draft ${tag}. Still waiting on: ${waiting.join(", ")}.`
    : `Draft ${tag} has Mac and Windows. Run with --publish to release it.`,
);
