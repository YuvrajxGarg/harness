// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no ECDH.
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as PairingGrantStore from "../auth/PairingGrantStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { CLOUD_LINK_REVOKED, CLOUD_LINKED_USER_ID } from "../cloud/config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as VznPush from "./VznPush.ts";

const phone = () => {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: "https://push.example.test/send/abc",
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: NodeCrypto.randomBytes(16).toString("base64url"),
    },
  };
};

const phoneSession = AuthSessionId.make("phone-session");

interface LayerInput {
  readonly status: number;
  readonly requests: Array<HttpClientRequest.HttpClientRequest>;
  readonly secrets?: Map<string, Uint8Array>;
  readonly isSignedIn?: SessionStore.SessionStore["Service"]["isSignedIn"];
  readonly latestRenewal?: SessionStore.SessionStore["Service"]["latestRenewal"];
  readonly isTrusted?: (key: string) => boolean;
  readonly policy?: Parameters<typeof ManagedPolicy.layerTest>[0];
  readonly changes?: Stream.Stream<SessionStore.SessionCredentialChange>;
  readonly threads?: Partial<
    Pick<
      ThreadManagement.ThreadManagementService["Service"],
      "getAgentAwarenessSnapshot" | "streamDomainEvents"
    >
  >;
}

const layerWith = ({
  status,
  requests,
  secrets = new Map(),
  isSignedIn = () => Effect.succeed(true),
  latestRenewal = () => Effect.succeedNone,
  isTrusted = () => false,
  policy,
  changes = Stream.never,
  threads = {},
}: LayerInput) => {
  return VznPush.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ServerSecretStore.ServerSecretStore)({
          get: (name) => Effect.sync(() => Option.fromNullishOr(secrets.get(name))),
          set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        }),
        Layer.mock(SessionStore.SessionStore)({
          cookieName: "test",
          legacyCookieName: undefined,
          isSignedIn,
          latestRenewal,
          streamChanges: changes,
        }),
        Layer.mock(PairingGrantStore.PairingGrantStore)({
          isConnectDeviceTrusted: (key) => Effect.sync(() => isTrusted(key)),
        }),
        ManagedPolicy.layerTest(policy),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env")),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          streamDomainEvents: threads.streamDomainEvents ?? Stream.never,
          getAgentAwarenessSnapshot:
            threads.getAgentAwarenessSnapshot ?? (() => Effect.die("unused")),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () => Effect.succeedSome({ title: "Shop app" } as never),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              requests.push(request);
              return HttpClientResponse.fromWeb(request, new Response(null, { status }));
            }),
          ),
        ),
      ),
    ),
  );
};

it.effect("sends an encrypted, VAPID-signed push to a subscribed phone", () => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  return Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    const status = yield* push.subscribe({ subscription, label: "iPhone" }, phoneSession);
    assert.strictEqual(status.devices.length, 1);
    yield* push.test(subscription.endpoint);
    const [request] = requests;
    assert.strictEqual(request?.method, "POST");
    assert.strictEqual(request?.url, subscription.endpoint);
    assert.strictEqual(request?.headers["content-encoding"], "aes128gcm");
    assert.match(request?.headers.authorization ?? "", /^vapid t=.+, k=.+$/);
    assert.strictEqual(request?.body._tag, "Uint8Array");
  }).pipe(Effect.provide(layerWith({ status: 201, requests })));
});

it.effect("forgets a phone whose subscription is gone", () =>
  Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    yield* push.subscribe({ subscription, label: "iPhone" }, phoneSession);
    const result = yield* Effect.flip(push.test(subscription.endpoint));
    assert.strictEqual(result.message, "This phone is no longer subscribed.");
    assert.strictEqual((yield* push.status).devices.length, 0);
  }).pipe(Effect.provide(layerWith({ status: 410, requests: [] }))),
);

it.effect("sends nothing to a phone whose sign-in was revoked, and forgets it", () => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  let signedIn = true;
  return Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    yield* push.subscribe({ subscription, label: "iPhone" }, phoneSession);
    signedIn = false;
    const result = yield* Effect.flip(push.test(subscription.endpoint));
    assert.strictEqual(result.message, "Turn on notifications on this phone first.");
    assert.strictEqual(requests.length, 0);
    signedIn = true;
    assert.deepStrictEqual((yield* push.status).devices, []);
  }).pipe(
    Effect.provide(
      layerWith({ status: 201, requests, isSignedIn: () => Effect.sync(() => signedIn) }),
    ),
  );
});

it.effect("keeps alerting the phones that are still signed in", () => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const other = AuthSessionId.make("other-session");
  return Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const kept = phone();
    yield* push.subscribe({ subscription: kept, label: "iPhone" }, phoneSession);
    const refused = yield* Effect.flip(
      push.subscribe(
        {
          subscription: { ...phone(), endpoint: "https://push.example.test/send/old" },
          label: "Old",
        },
        other,
      ),
    );
    assert.match(refused.message, /not turned on/);
    assert.deepStrictEqual(
      (yield* push.status).devices.map((device) => device.endpoint),
      [kept.endpoint],
    );
    yield* push.test(kept.endpoint);
    assert.strictEqual(requests.length, 1);
  }).pipe(
    Effect.provide(
      layerWith({ status: 201, requests, isSignedIn: (id) => Effect.succeed(id !== other) }),
    ),
  );
});

const storedDevices = (secrets: Map<string, Uint8Array>) =>
  JSON.parse(new TextDecoder().decode(secrets.get("vzn-push-subscriptions"))) as Array<unknown>;

const storeLegacyDevice = (secrets: Map<string, Uint8Array>) =>
  secrets.set(
    "vzn-push-subscriptions",
    new TextEncoder().encode(
      JSON.stringify([{ ...phone(), label: "Lost phone", createdAt: "2026-11-01T00:00:00.000Z" }]),
    ),
  );

it.effect("clears devices saved without a sign-in when it starts", () => {
  const secrets = new Map<string, Uint8Array>();
  storeLegacyDevice(secrets);
  return Effect.gen(function* () {
    yield* (yield* VznPush.VznPush).start();
    yield* Effect.yieldNow;
    assert.deepStrictEqual(storedDevices(secrets), []);
  }).pipe(Effect.scoped, Effect.provide(layerWith({ status: 201, requests: [], secrets })));
});

it.effect("deletes a phone as soon as its sign-in is revoked", () =>
  Effect.gen(function* () {
    const secrets = new Map<string, Uint8Array>();
    const changes = yield* PubSub.unbounded<SessionStore.SessionCredentialChange>();
    let signedIn = true;
    yield* Effect.gen(function* () {
      const push = yield* VznPush.VznPush;
      yield* push.start();
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* push.subscribe({ subscription: phone(), label: "iPhone" }, phoneSession);
      assert.strictEqual(storedDevices(secrets).length, 1);
      signedIn = false;
      yield* PubSub.publish(changes, { type: "clientRemoved", sessionId: phoneSession });
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.deepStrictEqual(storedDevices(secrets), []);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerWith({
          status: 201,
          requests: [],
          secrets,
          isSignedIn: () => Effect.sync(() => signedIn),
          changes: Stream.fromPubSub(changes),
        }),
      ),
    );
  }),
);

it.effect("sends nothing, and forgets nobody, when it cannot check who is signed in", () => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const secrets = new Map<string, Uint8Array>();
  return Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    yield* Effect.ignore(push.subscribe({ subscription, label: "iPhone" }, phoneSession));
    yield* Effect.flip(push.test(subscription.endpoint));
    assert.strictEqual(requests.length, 0);
    assert.strictEqual(storedDevices(secrets).length, 1);
  }).pipe(
    Effect.provide(
      layerWith({
        status: 201,
        requests,
        secrets,
        isSignedIn: (sessionId) =>
          Effect.fail(
            new SessionStore.SessionCredentialVerificationError({ sessionId, cause: "offline" }),
          ),
      }),
    ),
  );
});

it.effect("alerts again for a second request on the same thread right after the first", () =>
  Effect.gen(function* () {
    const requests: Array<HttpClientRequest.HttpClientRequest> = [];
    const events = yield* PubSub.unbounded<never>();
    const observed = yield* Queue.unbounded<void>();
    let requestId = "one";
    yield* Effect.gen(function* () {
      const push = yield* VznPush.VznPush;
      yield* push.subscribe({ subscription: phone(), label: "iPhone" }, phoneSession);
      yield* push.start();
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      for (const next of ["one", "one", "two"]) {
        requestId = next;
        yield* PubSub.publish(events, { type: "run.updated", threadId: "thread" } as never);
        yield* Queue.take(observed);
      }
      for (let turn = 0; turn < 50; turn += 1) yield* Effect.yieldNow;
      assert.strictEqual(requests.length, 2);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerWith({
          status: 201,
          requests,
          threads: {
            streamDomainEvents: Stream.fromPubSub(events),
            getAgentAwarenessSnapshot: () =>
              Queue.offer(observed, undefined).pipe(
                Effect.as({
                  threads: [
                    {
                      id: "thread",
                      projectId: "project",
                      title: "Fix login",
                      archivedAt: null,
                      status: "running",
                      latestRunId: "run",
                      activityRunStatus: "waiting",
                      updatedAt: DateTime.makeUnsafe("2026-12-03T23:40:00.000Z"),
                      modelSelection: { model: "m" },
                      lineage: { relationshipToParent: null, parentThreadId: null },
                      pendingRuntimeRequest: {
                        id: requestId,
                        kind: "command",
                        createdAt: DateTime.makeUnsafe("2026-12-03T23:40:00.000Z"),
                        blocking: true,
                      },
                    },
                  ],
                } as never),
              ),
          },
        }),
      ),
    );
  }),
);

const connectCases: ReadonlyArray<
  readonly [
    name: string,
    kept: boolean,
    change: (world: {
      secrets: Map<string, Uint8Array>;
      trusted: boolean;
      chainRevoked: boolean;
    }) => void,
    days?: number,
    policy?: LayerInput["policy"],
  ]
> = [
  ["while its key is still let in", true, () => {}],
  ["no longer once its key is removed", false, (world) => void (world.trusted = false)],
  ["no longer once any sign-in is revoked", false, (world) => void (world.chainRevoked = true)],
  [
    "no longer once Connect is unlinked",
    false,
    ({ secrets }) => void secrets.delete(CLOUD_LINKED_USER_ID),
  ],
  [
    "no longer once another account is linked",
    false,
    ({ secrets }) => void secrets.set(CLOUD_LINKED_USER_ID, new TextEncoder().encode("other")),
  ],
  [
    "no longer once Connect ends the link",
    false,
    ({ secrets }) => void secrets.set(CLOUD_LINK_REVOKED, new TextEncoder().encode("true")),
  ],
  ["a few days after it last renewed", true, () => {}, 6],
  ["no longer a week after it last renewed", false, () => {}, 8],
  [
    "no longer when policy turns Connect off",
    false,
    () => {},
    0,
    { schemaVersion: 1, organization: "Test", limits: { connect: false } },
  ],
];

it.effect.each(connectCases)(
  "alerts a Connect phone after its one-hour sign-in ran out: %s",
  ([, kept, change, days = 0, policy]) => {
    const requests: Array<HttpClientRequest.HttpClientRequest> = [];
    const secrets = new Map([[CLOUD_LINKED_USER_ID, new TextEncoder().encode("me")]]);
    const world = { secrets, trusted: true, chainRevoked: false };
    const renewed = AuthSessionId.make("renewed-session");
    let signedIn = true;
    return Effect.gen(function* () {
      const push = yield* VznPush.VznPush;
      const subscription = phone();
      yield* push.subscribe({ subscription, label: "iPhone" }, phoneSession);
      signedIn = false;
      change(world);
      const status = yield* push.status;
      assert.strictEqual(status.devices.length, kept ? 1 : 0);
      const result = yield* Effect.exit(push.test(subscription.endpoint));
      assert.strictEqual(result._tag, kept ? "Success" : "Failure");
      assert.strictEqual(requests.length, kept ? 1 : 0);
      if (kept) {
        assert.include(
          [...secrets.values()].map((value) => new TextDecoder().decode(value)).join(),
          renewed,
        );
      }
    }).pipe(
      Effect.provide(
        layerWith({
          status: 201,
          requests,
          secrets,
          policy,
          isSignedIn: () => Effect.sync(() => signedIn),
          isTrusted: () => world.trusted,
          latestRenewal: () =>
            DateTime.now.pipe(
              Effect.map((now) =>
                world.chainRevoked
                  ? Option.none()
                  : Option.some({
                      sessionId: renewed,
                      subject: "cloud-connect",
                      proofKeyThumbprint: "key",
                      expiresAt: DateTime.subtract(now, { days }),
                    }),
              ),
            ),
        }),
      ),
    );
  },
);
