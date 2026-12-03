#!/usr/bin/env node
// Runs the check a packaged app makes at startup on a built artifact. Since PR #29 an app that
// cannot verify its identity quits before its updater runs, so a release that misread its own
// Info.plist or app.asar/package.json would leave every auto-updated install unable to update out.
//
//   node scripts/verify-desktop-identity.ts <VZN.app | *-unpacked dir> [--test-build] [--commit <sha>]
import { extractFile } from "@electron/asar";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { verifyPackagedBuildIdentity } from "../apps/desktop/src/app/DesktopBuildIdentity.ts";

export class PackagedIdentityError extends Schema.TaggedError<PackagedIdentityError>()(
  "PackagedIdentityError",
  { appPath: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.appPath} would quit at startup: ${this.reason}`;
  }
}

const PackagedCommit = Schema.fromJsonString(Schema.Struct({ t3codeCommitHash: Schema.String }));

export class PackagedCommitError extends Schema.TaggedError<PackagedCommitError>()(
  "PackagedCommitError",
  { appPath: Schema.String, built: Schema.String, commit: Schema.String },
) {
  override get message(): string {
    return `${this.appPath} was built from ${this.built}, not from ${this.commit}`;
  }
}

/** Reads what main.ts reads, from a `.app` bundle or an unpacked Windows or Linux folder. */
export const readPackagedAppIdentity = Effect.fn("desktopIdentity.read")(function* (input: {
  readonly appPath: string;
  readonly expectTestBuild: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isMacBundle = input.appPath.replace(/[/\\]+$/u, "").endsWith(".app");
  const resources = isMacBundle
    ? path.join(input.appPath, "Contents", "Resources")
    : path.join(input.appPath, "resources");
  const packageJson = yield* Effect.try({
    try: () => extractFile(path.join(resources, "app.asar"), "package.json").toString("utf8"),
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));
  const macInfoPlist = isMacBundle
    ? yield* fs
        .readFileString(path.join(input.appPath, "Contents", "Info.plist"))
        .pipe(Effect.orElseSucceed(() => undefined))
    : undefined;
  return verifyPackagedBuildIdentity({
    isPackaged: true,
    bakedTestBuild: input.expectTestBuild,
    packageJson,
    macInfoPlist,
    platform: isMacBundle ? "darwin" : "win32",
  });
});

/** Fails unless the app would start as the expected kind of build. */
export const verifyPackagedAppIdentity = Effect.fn("desktopIdentity.verify")(function* (input: {
  readonly appPath: string;
  readonly expectTestBuild: boolean;
}) {
  const identity = yield* readPackagedAppIdentity(input);
  if (identity._tag !== "Verified") {
    return yield* new PackagedIdentityError({ appPath: input.appPath, reason: identity.reason });
  }
});

/** Fails unless the app says it was built from `commit` (it stores a short hash). */
export const verifyPackagedAppCommit = Effect.fn("desktopIdentity.verifyCommit")(function* (input: {
  readonly appPath: string;
  readonly commit: string;
}) {
  const path = yield* Path.Path;
  const isMacBundle = input.appPath.replace(/[/\\]+$/u, "").endsWith(".app");
  const asar = path.join(
    input.appPath,
    isMacBundle ? "Contents/Resources" : "resources",
    "app.asar",
  );
  const built = yield* Effect.try({
    try: () => extractFile(asar, "package.json").toString("utf8"),
    catch: () => undefined,
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(PackagedCommit)),
    Effect.map((parsed) => parsed.t3codeCommitHash),
    Effect.orElseSucceed(() => "unknown"),
  );
  if (!/^[0-9a-f]{12,40}$/u.test(built) || !input.commit.startsWith(built)) {
    return yield* new PackagedCommitError({ appPath: input.appPath, built, commit: input.commit });
  }
});

const verifyDesktopIdentityCli = Command.make(
  "verify-desktop-identity",
  {
    appPath: Argument.String("app").pipe(
      Argument.withDescription("A packaged VZN.app, or an electron-builder *-unpacked folder."),
    ),
    testBuild: Flag.Boolean("test-build").pipe(
      Flag.withDescription("Expect a test build instead of a release."),
      Flag.withDefault(false),
    ),
    commit: Flag.String("commit").pipe(
      Flag.withDescription("Also expect a build of this full commit."),
      Flag.optional,
    ),
  },
  ({ appPath, testBuild, commit }) =>
    verifyPackagedAppIdentity({ appPath, expectTestBuild: testBuild }).pipe(
      Effect.andThen(
        Option.match(commit, {
          onNone: () => Effect.void,
          onSome: (sha) => verifyPackagedAppCommit({ appPath, commit: sha }),
        }),
      ),
      Effect.andThen(
        Console.log(`${appPath} verifies as a ${testBuild ? "test build" : "release"}.`),
      ),
    ),
).pipe(Command.withDescription("Check that a packaged desktop app would pass its startup check."));

if (import.meta.main) {
  Command.run(verifyDesktopIdentityCli, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
