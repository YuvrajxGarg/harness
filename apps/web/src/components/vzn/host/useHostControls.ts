import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useServerConfigs } from "../../../state/entities";
import { useEnvironment } from "../../../state/environments";
import {
  agentGuardsLive,
  agentsPause,
  agentsResume,
  hostControlLive,
  hostSetKeepAwake,
  hostSleepNow,
  hostStayAwake,
} from "../../../state/hostControl";
import { useEnvironmentQuery } from "../../../state/query";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";

/**
 * The computer's status and the controls a phone or the menu bar offers on it. `status` stays
 * null unless the server says the lid-closed preview is on, so callers show nothing without it.
 */
export function useHostControls(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const configs = useServerConfigs();
  const watched =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.lidClosedPreview === true
      ? environmentId
      : null;
  const status = useEnvironmentQuery(
    watched === null ? null : hostControlLive({ environmentId: watched, input: {} }),
  ).data;
  const guards = useEnvironmentQuery(
    watched === null ? null : agentGuardsLive({ environmentId: watched, input: {} }),
  ).data;
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const mayOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const pauseCommand = useAtomCommand(agentsPause, { reportFailure: false });
  const resumeCommand = useAtomCommand(agentsResume, { reportFailure: false });
  const stayAwakeCommand = useAtomCommand(hostStayAwake, { reportFailure: false });
  const sleepCommand = useAtomCommand(hostSleepNow, { reportFailure: false });
  const keepAwakeCommand = useAtomCommand(hostSetKeepAwake, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async <A extends { readonly _tag: "Success" | "Failure" }>(
    call: (environmentId: EnvironmentId) => Promise<A>,
  ): Promise<A | null> => {
    if (environmentId === null) return null;
    setSending(true);
    setError(null);
    const result = await call(environmentId);
    setSending(false);
    if (result._tag === "Success") return result;
    const failure = squashAtomCommandFailure(result as never);
    setError(
      failure instanceof Error && failure.message !== ""
        ? failure.message
        : gt("VZN could not confirm that. Check again before you retry."),
    );
    return null;
  };
  const target = (threadId: ThreadId | undefined) => (threadId === undefined ? {} : { threadId });

  return {
    label: environment?.label ?? null,
    status,
    guards,
    connected,
    canAct: connected && mayOperate && !sending,
    mayOperate,
    error,
    pause: (threadId?: ThreadId) =>
      send((environmentId) => pauseCommand({ environmentId, input: target(threadId) })),
    resume: (threadId?: ThreadId) =>
      send((environmentId) => resumeCommand({ environmentId, input: target(threadId) })),
    /** The master switch; the server takes it only from this computer's own app. */
    setKeepAwake: (enabled: boolean) =>
      send((environmentId) => keepAwakeCommand({ environmentId, input: { enabled } })),
    stayAwake: (minutes: number | null) =>
      send((environmentId) => stayAwakeCommand({ environmentId, input: { minutes } })),
    /** True once the computer took the request. */
    sleepNow: async () => {
      const result = await send((environmentId) => sleepCommand({ environmentId, input: {} }));
      return result !== null;
    },
  };
}

export type HostControls = ReturnType<typeof useHostControls>;
