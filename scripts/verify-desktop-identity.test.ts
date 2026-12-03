import { createPackage } from "@electron/asar";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  readPackagedAppIdentity,
  verifyPackagedAppCommit,
  verifyPackagedAppIdentity,
} from "./verify-desktop-identity.ts";

const plist = (bundleId: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key>\n<string>${bundleId}</string>\n</dict></plist>\n`;

const fixture = Effect.fn(function* (input: {
  readonly mac: boolean;
  readonly packageJson: Record<string, unknown>;
  readonly bundleId?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "vzn-identity-" });
  const appPath = input.mac ? path.join(root, "VZN.app") : path.join(root, "win-unpacked");
  const resources = input.mac
    ? path.join(appPath, "Contents", "Resources")
    : path.join(appPath, "resources");
  const source = path.join(root, "source");
  yield* fs.makeDirectory(source, { recursive: true });
  yield* fs.writeFileString(path.join(source, "package.json"), JSON.stringify(input.packageJson));
  yield* fs.makeDirectory(resources, { recursive: true });
  yield* Effect.promise(() => createPackage(source, path.join(resources, "app.asar")));
  if (input.bundleId !== undefined) {
    yield* fs.writeFileString(path.join(appPath, "Contents", "Info.plist"), plist(input.bundleId));
  }
  return appPath;
});

describe("verify-desktop-identity", () => {
  it.effect("accepts only an app built from the expected commit", () =>
    Effect.gen(function* () {
      const commit = "0123456789ab".padEnd(40, "c");
      const built = (t3codeCommitHash?: string) =>
        fixture({ mac: true, packageJson: { name: "vzn", t3codeCommitHash } });
      yield* verifyPackagedAppCommit({ appPath: yield* built("0123456789ab"), commit });
      for (const hash of ["ba9876543210", "0123456", "", "unknown", undefined]) {
        const error = yield* Effect.flip(
          verifyPackagedAppCommit({ appPath: yield* built(hash), commit }),
        );
        assert.strictEqual(error._tag, "PackagedCommitError", String(hash));
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("verifies a Mac release and refuses it as a test build", () =>
    Effect.gen(function* () {
      const appPath = yield* fixture({
        mac: true,
        packageJson: { name: "vzn" },
        bundleId: "com.pxlvzn.vzn",
      });
      assert.deepStrictEqual(yield* readPackagedAppIdentity({ appPath, expectTestBuild: false }), {
        _tag: "Verified",
        isTestBuild: false,
      });
      const asTest = yield* Effect.flip(
        verifyPackagedAppIdentity({ appPath, expectTestBuild: true }),
      );
      assert.strictEqual(asTest._tag, "PackagedIdentityError");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails a release whose bundle id says test build", () =>
    Effect.gen(function* () {
      const appPath = yield* fixture({
        mac: true,
        packageJson: { name: "vzn" },
        bundleId: "com.pxlvzn.vzn.test",
      });
      const identity = yield* readPackagedAppIdentity({ appPath, expectTestBuild: false });
      assert.strictEqual(identity._tag, "Inconsistent");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails a Mac bundle without a readable Info.plist", () =>
    Effect.gen(function* () {
      const appPath = yield* fixture({ mac: true, packageJson: { name: "vzn" } });
      assert.deepStrictEqual(yield* readPackagedAppIdentity({ appPath, expectTestBuild: false }), {
        _tag: "Inconsistent",
        reason: "The app's bundle id could not be read.",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reads the package.json marker from an unpacked Windows app", () =>
    Effect.gen(function* () {
      const release = yield* fixture({ mac: false, packageJson: { name: "vzn" } });
      const test = yield* fixture({
        mac: false,
        packageJson: { name: "vzn", vznTestBuild: true },
      });
      yield* verifyPackagedAppIdentity({ appPath: release, expectTestBuild: false });
      yield* verifyPackagedAppIdentity({ appPath: test, expectTestBuild: true });
      const testAsRelease = yield* readPackagedAppIdentity({
        appPath: test,
        expectTestBuild: false,
      });
      assert.strictEqual(testAsRelease._tag, "Inconsistent");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
