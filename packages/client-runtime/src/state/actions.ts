import { WS_METHODS, type EnvironmentId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Effect from "effect/Effect";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { request } from "../rpc/client.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

const STALE_MS = 9_000;

/**
 * Reads of GitHub Actions, and the one write: rerun or cancel. No read polls by itself: the page
 * that shows them decides when to.
 */
export function createActionsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Environments whose next list read asks the server to skip what it holds.
  const forced = new Set<EnvironmentId>();
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:actions:list",
    tag: WS_METHODS.actionsList,
    staleTimeMs: STALE_MS,
    execute: Effect.fnUntraced(function* (input) {
      const {
        target: { environmentId },
      } = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      return yield* request(
        WS_METHODS.actionsList,
        forced.delete(environmentId) ? { ...input, refresh: true } : input,
      );
    }),
  });
  return {
    list,
    refreshList(
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      options: { readonly force: boolean },
    ) {
      if (options.force) forced.add(environmentId);
      registry.refresh(list({ environmentId, input: {} }));
    },
    jobs: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:actions:jobs",
      tag: WS_METHODS.actionsJobs,
      staleTimeMs: STALE_MS,
    }),
    release: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:actions:release",
      tag: WS_METHODS.actionsRelease,
      staleTimeMs: STALE_MS,
    }),
    // Write access rarely changes, so it is asked once per repository while the page is open.
    access: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:actions:access",
      tag: WS_METHODS.actionsAccess,
      staleTimeMs: 5 * 60_000,
    }),
    control: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:actions:control",
      tag: WS_METHODS.actionsControl,
    }),
    jobLog: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:actions:job-log",
      tag: WS_METHODS.actionsJobLog,
      staleTimeMs: 10 * 60_000,
    }),
  };
}
