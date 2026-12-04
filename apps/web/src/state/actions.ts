import { createActionsEnvironmentAtoms } from "@t3tools/client-runtime/state/actions";
import { selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import type {
  ActionsListResult,
  ActionsRepositoryRef,
  ActionsReleaseInput,
  ActionsRunRef,
  ActionsTestsInput,
  ActionsTestsResult,
  EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useMessages } from "gt-react";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "./query";

const actionsEnvironment = createActionsEnvironmentAtoms(connectionAtomRuntime);

export interface ActionsAnswer {
  readonly environmentId: EnvironmentId;
  readonly data: ActionsListResult | null;
  readonly updatedAt: number;
  readonly error: string | null;
  readonly isPending: boolean;
}

// Keyed by text, so a render that lists the same environments or runs reads the same atom.
const listsAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as ReadonlyArray<EnvironmentId>).map((environmentId) => ({
      environmentId,
      result: get(actionsEnvironment.list({ environmentId, input: {} })),
    })),
  ),
);
const jobsOfAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as ReadonlyArray<ActionsRunTarget>).map(
      (target) => selectEnvironmentQueryData(get(actionsEnvironment.jobs(target))) ?? null,
    ),
  ),
);

/** The runs of each environment, in the order given. */
export function useActionsLists(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<ActionsAnswer> {
  const resolve = useMessages();
  const results = useAtomValue(listsAtom(JSON.stringify(environmentIds)));
  return results.map(({ environmentId, result }) => ({
    environmentId,
    data: selectEnvironmentQueryData(result) ?? null,
    updatedAt: result._tag === "Success" ? result.timestamp : 0,
    error: result._tag === "Failure" ? formatEnvironmentQueryError(result.cause, resolve) : null,
    isPending: result.waiting || AsyncResult.isInitial(result),
  }));
}

export const refreshActionsLists = (
  environmentIds: ReadonlyArray<EnvironmentId>,
  options: { readonly force: boolean },
) => {
  for (const environmentId of environmentIds) {
    actionsEnvironment.refreshList(appAtomRegistry, environmentId, options);
  }
};

export interface ActionsRunTarget {
  readonly environmentId: EnvironmentId;
  readonly input: ActionsRunRef;
}

export const useActionsJobs = (target: ActionsRunTarget | null) =>
  useEnvironmentQuery(target === null ? null : actionsEnvironment.jobs(target));

/** The jobs of several runs at once, by position. */
export function useActionsJobsOf(targets: ReadonlyArray<ActionsRunTarget>) {
  return useAtomValue(jobsOfAtom(JSON.stringify(targets)));
}

export interface ActionsReleaseTarget {
  readonly environmentId: EnvironmentId;
  readonly input: ActionsReleaseInput;
}

export const useActionsRelease = (target: ActionsReleaseTarget | null) =>
  useEnvironmentQuery(target === null ? null : actionsEnvironment.release(target));

export const refreshActionsRelease = (target: ActionsReleaseTarget) =>
  appAtomRegistry.refresh(actionsEnvironment.release(target));

export const refreshActionsJobs = (target: ActionsRunTarget) =>
  appAtomRegistry.refresh(actionsEnvironment.jobs(target));

export const useActionsJobLog = (
  target: (ActionsRunTarget & { readonly input: { readonly jobId: number } }) | null,
) => useEnvironmentQuery(target === null ? null : actionsEnvironment.jobLog(target));

export interface ActionsRepositoryTarget {
  readonly environmentId: EnvironmentId;
  readonly input: ActionsRepositoryRef;
}

/** Whether the account may rerun and cancel this repository's runs; null until known. */
export const useActionsAccess = (target: ActionsRepositoryTarget | null) =>
  useEnvironmentQuery(target === null ? null : actionsEnvironment.access(target));

export const actionsControlCommand = actionsEnvironment.control;

export interface ActionsTestsTarget {
  readonly environmentId: EnvironmentId;
  readonly input: ActionsTestsInput;
}

export const useActionsTests = (target: ActionsTestsTarget | null) =>
  useEnvironmentQuery(target === null ? null : actionsEnvironment.tests(target));

export const refreshActionsTests = (target: ActionsTestsTarget) =>
  appAtomRegistry.refresh(actionsEnvironment.tests(target));

const testsOfAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as ReadonlyArray<EnvironmentId>).map((environmentId) => ({
      environmentId,
      data: (selectEnvironmentQueryData(
        get(actionsEnvironment.tests({ environmentId, input: {} })),
      ) ?? null) as ActionsTestsResult | null,
    })),
  ),
);

/** Every thread with recent tests, of each environment in the order given. */
export function useActionsTestsOf(environmentIds: ReadonlyArray<EnvironmentId>) {
  return useAtomValue(testsOfAtom(JSON.stringify(environmentIds)));
}

export const refreshActionsTestsOf = (environmentIds: ReadonlyArray<EnvironmentId>) => {
  for (const environmentId of environmentIds) {
    appAtomRegistry.refresh(actionsEnvironment.tests({ environmentId, input: {} }));
  }
};

type ActionsJobLogTarget = ActionsRunTarget & {
  readonly input: ActionsRunRef & { readonly jobId: number };
};
const jobLogsOfAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as ReadonlyArray<ActionsJobLogTarget>).map((target) => {
      const result = get(actionsEnvironment.jobLog(target));
      return {
        data: selectEnvironmentQueryData(result) ?? null,
        failed: result._tag === "Failure",
      };
    }),
  ),
);

/** The logs of several jobs at once, by position. Each is read once and kept. */
export function useActionsJobLogsOf(targets: ReadonlyArray<ActionsJobLogTarget>) {
  return useAtomValue(jobLogsOfAtom(JSON.stringify(targets)));
}
