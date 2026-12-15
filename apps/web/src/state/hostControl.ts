import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

/** Paused agents and the guards that paused them. */
export const agentGuardsLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agent-guards:live",
  tag: WS_METHODS.agentGuardsSubscribe,
});

/** The computer's health, stay awake and master switch. */
export const hostControlLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:host-control:live",
  tag: WS_METHODS.hostControlSubscribe,
  // Each subscription reads the computer every few seconds, so it ends with its screen.
  idleTtlMs: 0,
});

export const agentsPause = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-guards:pause",
  tag: WS_METHODS.agentGuardsPause,
});

export const agentsResume = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-guards:resume",
  tag: WS_METHODS.agentGuardsResume,
});

export const hostStayAwake = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:host-control:stay-awake",
  tag: WS_METHODS.hostControlStayAwake,
});

/** Only the VZN app on that computer may call this; the server refuses everyone else. */
export const hostSetKeepAwake = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:host-control:keep-awake-switch",
  tag: WS_METHODS.hostControlSetKeepAwake,
});

export const hostSleepNow = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:host-control:sleep-now",
  tag: WS_METHODS.hostControlSleepNow,
});
