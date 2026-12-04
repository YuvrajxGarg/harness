import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import {
  type AuthSessionId,
  type EnvironmentId,
  isListedThreadLineage,
  type RuntimeRequestId,
  type ThreadId,
  type VznPushMessage,
  type VznPushStatus,
  type VznPushSubscribeInput,
  type VznPushSubscription,
  VznPushError,
} from "@t3tools/contracts";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { shouldPublishAgentAwarenessEvent } from "../relay/AgentAwarenessRelay.ts";
import { forkParked } from "../serverActivation.ts";
import {
  encryptPushPayload,
  generateVapidKeys,
  type VapidKeys,
  vapidAuthorization,
} from "./webPushCrypto.ts";

const VAPID_SECRET = "vzn-push-vapid";
const SUBSCRIPTIONS_SECRET = "vzn-push-subscriptions";
// Push services want a contact; Apple rejects mailto addresses on localhost.
const VAPID_SUBJECT = "https://github.com/YuvrajxGarg/vzn";
const MAX_DEVICES = 20;
/** A thread that flickers between states inside this window buzzes once, not once per flicker. */
const REPEAT_ALERT_MS = 60_000;
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

interface StoredDevice extends VznPushSubscription {
  /** The sign-in that turned alerts on. Absent on devices saved before alerts were tied to one. */
  readonly sessionId?: AuthSessionId;
  readonly label: string;
  readonly createdAt: string;
}

type AlertPhase = "waiting_for_approval" | "waiting_for_input" | "completed" | "failed";

// Shown on a locked screen, so it never names the chat, the project or the command.
const ALERT_COPY: Record<AlertPhase, { readonly title: string; readonly body: string }> = {
  waiting_for_approval: {
    title: "Your crew needs your OK",
    body: "Unlock to see what and answer.",
  },
  waiting_for_input: {
    title: "Your crew has a question",
    body: "Unlock to read it and answer.",
  },
  completed: { title: "Your crew finished", body: "Unlock to see the result." },
  failed: { title: "Your crew hit a problem", body: "Unlock to see what happened." },
};

/** Whether moving between two phases is worth buzzing a phone for. */
export function pushAlertFor(previous: string | undefined, next: string | null): AlertPhase | null {
  if (next === null || next === previous) return null;
  switch (next) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return next;
    case "completed":
    case "failed":
      // Only a run seen live may alert, so a restart or a rename never replays an old result.
      return previous === "running" ||
        previous === "starting" ||
        previous === "waiting_for_approval" ||
        previous === "waiting_for_input"
        ? next
        : null;
    default:
      return null;
  }
}

/**
 * One "Finished" per piece of work: a run that a background task holds open flips between running
 * and completed, and each background task that finishes wakes the thread with another run.
 */
export function finishAlertAllowed(
  lastFinishedRunId: string | undefined,
  run: { readonly id: string | null; readonly backgroundWake: boolean },
): boolean {
  if (run.id !== null && run.id === lastFinishedRunId) return false;
  return !(run.backgroundWake && lastFinishedRunId !== undefined);
}

export function threadPushMessage(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly phase: AlertPhase;
  /** The request the alert is about, so opening it later can say it was already answered. */
  readonly request: { readonly threadId: ThreadId; readonly requestId: RuntimeRequestId } | null;
}): VznPushMessage {
  const path = `/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  const search =
    input.request === null
      ? ""
      : `?${new URLSearchParams({
          request: input.request.requestId,
          requestThread: input.request.threadId,
        }).toString()}`;
  return {
    ...ALERT_COPY[input.phase],
    url: `${path}${search}`,
    tag: `thread:${input.threadId}`,
  };
}

export class VznPush extends Context.Service<
  VznPush,
  {
    readonly status: Effect.Effect<VznPushStatus, VznPushError>;
    readonly subscribe: (
      input: VznPushSubscribeInput,
      sessionId: AuthSessionId,
    ) => Effect.Effect<VznPushStatus, VznPushError>;
    readonly unsubscribe: (endpoint: string) => Effect.Effect<VznPushStatus, VznPushError>;
    readonly test: (endpoint: string) => Effect.Effect<void, VznPushError>;
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/vznPush/VznPush") {}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sessions = yield* SessionStore.SessionStore;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const http = yield* HttpClient.HttpClient;
  const lock = yield* Semaphore.make(1);
  const phaseByThread = new Map<ThreadId, string>();
  // Child threads waiting on the user, kept apart so the parent's own events don't flip the
  // phase back and re-send the same approval alert each time.
  const waitingChildren = new Map<
    ThreadId,
    {
      readonly parentId: ThreadId;
      readonly phase: string;
      readonly requestId: RuntimeRequestId;
    }
  >();
  const finishedRunByThread = new Map<ThreadId, string>();
  const lastAlertByThread = new Map<ThreadId, { readonly key: string; readonly atMs: number }>();
  const alertedRequestByThread = new Map<ThreadId, RuntimeRequestId>();

  const fail = (message: string) => (cause: unknown) =>
    new VznPushError({
      message: cause instanceof Error ? `${message}: ${cause.message}` : message,
    });

  const readJson = <A>(name: string) =>
    secrets.get(name).pipe(
      Effect.map((bytes) =>
        Option.isSome(bytes) ? (JSON.parse(new TextDecoder().decode(bytes.value)) as A) : null,
      ),
      Effect.mapError(fail("Could not read push settings")),
    );
  const writeJson = (name: string, value: unknown) =>
    secrets
      .set(name, new TextEncoder().encode(encodeJson(value)))
      .pipe(Effect.mapError(fail("Could not save push settings")));

  const vapidKeys = lock.withPermits(1)(
    Effect.gen(function* () {
      const existing = yield* readJson<VapidKeys>(VAPID_SECRET);
      if (existing) return existing;
      const created = generateVapidKeys();
      yield* writeJson(VAPID_SECRET, created);
      return created;
    }),
  );
  const readDevices = readJson<ReadonlyArray<StoredDevice>>(SUBSCRIPTIONS_SECRET).pipe(
    Effect.map((devices) => devices ?? []),
  );
  const updateDevices = (
    change: (devices: ReadonlyArray<StoredDevice>) => ReadonlyArray<StoredDevice>,
  ) =>
    lock.withPermits(1)(
      readDevices.pipe(
        Effect.map(change),
        Effect.tap((devices) => writeJson(SUBSCRIPTIONS_SECRET, devices)),
      ),
    );
  // The sign-in is read each time, not only on a revocation event: the CLI can revoke from another
  // process. A device with no sign-in cannot be shown to be allowed, so it goes too.
  const signedInDevices = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const devices = yield* readDevices;
        const kept = yield* Effect.filter(devices, (device) =>
          device.sessionId === undefined
            ? Effect.succeed(false)
            : sessions.isSignedIn(device.sessionId),
        );
        if (kept.length < devices.length) yield* writeJson(SUBSCRIPTIONS_SECRET, kept);
        return kept;
      }),
    )
    .pipe(Effect.mapError(fail("Could not check which phones are signed in")));

  const status = Effect.gen(function* () {
    const keys = yield* vapidKeys;
    const devices = yield* signedInDevices;
    return {
      publicKey: keys.publicKey,
      devices: devices.map(({ endpoint, label, createdAt }) => ({ endpoint, label, createdAt })),
    } satisfies VznPushStatus;
  });

  const deliver = Effect.fn("VznPush.deliver")(function* (
    device: StoredDevice,
    message: VznPushMessage,
  ) {
    const keys = yield* vapidKeys;
    const nowSeconds = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
    const body = encryptPushPayload(new TextEncoder().encode(encodeJson(message)), device.keys);
    const response = yield* http
      .execute(
        HttpClientRequest.post(device.endpoint).pipe(
          HttpClientRequest.setHeaders({
            TTL: "86400",
            Urgency: "high",
            "Content-Encoding": "aes128gcm",
            Authorization: vapidAuthorization({
              endpoint: device.endpoint,
              keys,
              subject: VAPID_SUBJECT,
              nowSeconds,
            }),
          }),
          HttpClientRequest.bodyUint8Array(new Uint8Array(body), "application/octet-stream"),
        ),
      )
      .pipe(
        Effect.timeout("15 seconds"),
        Effect.mapError(fail("Could not reach the phone's push service")),
      );
    if (response.status === 404 || response.status === 410) {
      // The browser dropped this subscription; forget it.
      yield* updateDevices((devices) => devices.filter((d) => d.endpoint !== device.endpoint));
      return yield* new VznPushError({ message: "This phone is no longer subscribed." });
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* new VznPushError({
        message: `The push service refused the notification (${response.status}).`,
      });
    }
  });

  const broadcast = Effect.fn("VznPush.broadcast")(function* (message: VznPushMessage) {
    const devices = yield* signedInDevices.pipe(
      Effect.catch((error) =>
        Effect.logWarning("phone notification not sent", { reason: error.message }).pipe(
          Effect.as([] as ReadonlyArray<StoredDevice>),
        ),
      ),
    );
    yield* Effect.forEach(
      devices,
      (device) =>
        deliver(device, message).pipe(
          Effect.catch((error) =>
            Effect.logWarning("phone notification not delivered", { reason: error.message }),
          ),
        ),
      { concurrency: 4, discard: true },
    );
  });

  const readThread = (threadId: ThreadId) =>
    threads
      .getAgentAwarenessSnapshot(threadId)
      .pipe(Effect.map((snapshot): AgentAwarenessThread | null => snapshot.threads[0] ?? null));

  const topLevelThread = Effect.fnUntraced(function* (thread: AgentAwarenessThread) {
    const seen = new Set<ThreadId>([thread.id]);
    let current: AgentAwarenessThread | null = thread;
    while (current !== null && !isListedThreadLineage(current.lineage)) {
      const parentId: ThreadId | null = current.lineage.parentThreadId;
      if (parentId === null || seen.has(parentId)) return null;
      seen.add(parentId);
      current = yield* readThread(parentId);
    }
    return current;
  });

  const observeThread = Effect.fn("VznPush.observeThread")(function* (threadId: ThreadId) {
    const shell = yield* readThread(threadId);
    if (shell === null || shell.archivedAt !== null) {
      phaseByThread.delete(threadId);
      waitingChildren.delete(threadId);
      return;
    }
    const thread = yield* topLevelThread(shell);
    if (thread === null) return;
    // A subagent asking for approval surfaces on the thread the user started.
    if (thread.id !== shell.id) {
      if (shell.pendingRuntimeRequest != null) {
        waitingChildren.set(shell.id, {
          parentId: thread.id,
          phase:
            shell.pendingRuntimeRequest.kind === "user_input"
              ? "waiting_for_input"
              : "waiting_for_approval",
          requestId: shell.pendingRuntimeRequest.id,
        });
      } else {
        waitingChildren.delete(shell.id);
      }
    }
    const [waitingChildId, waitingChild] = [...waitingChildren].find(
      ([, child]) => child.parentId === thread.id,
    ) ?? [null, null];
    const childWaits = waitingChild?.phase ?? null;
    const project = yield* projects.getById(thread.projectId);
    if (Option.isNone(project)) return;
    const environmentId = yield* serverEnvironment.getEnvironmentId;
    const state = projectThreadAwarenessV2({ environmentId, project: project.value, thread });
    const phase = childWaits ?? state?.phase ?? null;
    const previous = phaseByThread.get(thread.id);
    if (phase === null) phaseByThread.delete(thread.id);
    else phaseByThread.set(thread.id, phase);
    const run = { id: thread.latestRunId, backgroundWake: thread.latestRunBackgroundWake === true };
    // A run the user started opens a new piece of work, so its finish may alert again.
    if (!run.backgroundWake && run.id !== null && finishedRunByThread.get(thread.id) !== run.id) {
      if (phase === "starting" || phase === "running") finishedRunByThread.delete(thread.id);
    }
    const request =
      waitingChildId !== null
        ? { threadId: waitingChildId, requestId: waitingChild.requestId }
        : thread.pendingRuntimeRequest != null
          ? { threadId: thread.id, requestId: thread.pendingRuntimeRequest.id }
          : null;
    // A secret or link card is a turn item; only runtime requests can be looked up later.
    const linkedRequest =
      waitingChildId === null && thread.pendingRuntimeRequest?.userOnly === true ? null : request;
    // A second request with no pause between them is a new thing to answer.
    const alert = pushAlertFor(
      (phase === "waiting_for_approval" || phase === "waiting_for_input") &&
        request !== null &&
        alertedRequestByThread.get(thread.id) !== request.requestId
        ? undefined
        : previous,
      phase,
    );
    if (request === null) alertedRequestByThread.delete(thread.id);
    else alertedRequestByThread.set(thread.id, request.requestId);
    if (alert === null) return;
    if (alert === "completed" || alert === "failed") {
      if (!finishAlertAllowed(finishedRunByThread.get(thread.id), run)) return;
      if (run.id !== null) finishedRunByThread.set(thread.id, run.id);
    }
    const nowMs = (yield* DateTime.now).epochMilliseconds;
    if (alert === "completed" && isSnoozed(thread, nowMs)) return;
    const message = threadPushMessage({
      environmentId,
      threadId: thread.id,
      phase: alert,
      request:
        alert === "waiting_for_approval" || alert === "waiting_for_input" ? linkedRequest : null,
    });
    const last = lastAlertByThread.get(thread.id);
    const alertKey = `${alert}:${message.url}`;
    if (last && last.key === alertKey && nowMs - last.atMs < REPEAT_ALERT_MS) return;
    lastAlertByThread.set(thread.id, { key: alertKey, atMs: nowMs });
    yield* broadcast(message);
  });

  return VznPush.of({
    status,
    subscribe: Effect.fn("VznPush.subscribe")(function* (
      input: VznPushSubscribeInput,
      sessionId: AuthSessionId,
    ) {
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      yield* updateDevices((devices) =>
        [
          { ...input.subscription, label: input.label.trim() || "Phone", createdAt, sessionId },
          ...devices.filter((device) => device.endpoint !== input.subscription.endpoint),
        ].slice(0, MAX_DEVICES),
      );
      return yield* status;
    }),
    unsubscribe: Effect.fn("VznPush.unsubscribe")(function* (endpoint: string) {
      yield* updateDevices((devices) => devices.filter((device) => device.endpoint !== endpoint));
      return yield* status;
    }),
    test: Effect.fn("VznPush.test")(function* (endpoint: string) {
      const device = (yield* signedInDevices).find((d) => d.endpoint === endpoint);
      if (!device) {
        return yield* new VznPushError({ message: "Turn on notifications on this phone first." });
      }
      yield* deliver(device, {
        title: "VZN",
        body: "Notifications are on. You'll hear from your crew here.",
        url: "/",
        tag: "vzn:test",
      });
    }),
    start: Effect.fn("VznPush.start")(function* () {
      const forgetSignedOut = signedInDevices.pipe(
        Effect.catch((error) =>
          Effect.logWarning("signed-out phones not cleared", { reason: error.message }),
        ),
      );
      yield* forkParked(
        Stream.runForEach(
          sessions.streamChanges.pipe(Stream.filter((change) => change.type === "clientRemoved")),
          () => forgetSignedOut,
        ),
      );
      yield* Effect.forkScoped(forgetSignedOut);
      yield* forkParked(
        Stream.runForEach(threads.streamDomainEvents, (event) =>
          shouldPublishAgentAwarenessEvent(event)
            ? observeThread(event.threadId).pipe(
                Effect.catchCause((cause) =>
                  Effect.logDebug("phone notification check failed", { cause }),
                ),
              )
            : Effect.void,
        ),
      );
    }),
  });
});

export const layer = Layer.effect(VznPush, make);
