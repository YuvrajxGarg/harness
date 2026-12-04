import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { ToastVisualKind } from "../ui/toastVisual";
import { agentForThread, taskState, taskTitle, type VznAgent } from "./agents";

/** Opens the chat of a task that waits on the user. Only there is the full request shown to answer. */
export function ReviewButton({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const navigate = useNavigate();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() =>
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) })
      }
    >
      <T>Review</T>
    </Button>
  );
}

/** Toasts when an agent needs you, finishes, fails, or hands work to another agent. */
export function VznAgentToasts({
  agents,
  threads,
}: {
  readonly agents: ReadonlyArray<VznAgent>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const seen = useRef<Set<string> | null>(null);
  const events = threads.flatMap((thread) => {
    const agent = agentForThread(thread, agents);
    if (!agent) return [];
    const list: Array<{
      key: string;
      title: string;
      visual: ToastVisualKind;
      thread: EnvironmentThreadShell;
    }> = [];
    const state = taskState(thread);
    if (state === "needs-you") {
      list.push({
        key: `needs:${thread.id}:${thread.pendingUserInputAt ?? thread.updatedAt}`,
        title: gt("{name} needs your approval", { name: agent.label }),
        visual: "approval",
        thread,
      });
    }
    const run = thread.latestRun;
    if (run?.completedAt && state !== "needs-you" && state !== "running" && state !== "queued") {
      list.push({
        key: `end:${thread.id}:${run.runId}`,
        title:
          state === "failed"
            ? gt("{name} hit a problem", { name: agent.label })
            : state === "review"
              ? gt("{name} has something to review", { name: agent.label })
              : gt("{name} finished", { name: agent.label }),
        visual: state === "failed" ? "failed" : "session",
        thread,
      });
    }
    const parentId = thread.lineage.parentThreadId;
    const parent = parentId ? threads.find((candidate) => candidate.id === parentId) : undefined;
    const from = parent ? agentForThread(parent, agents) : undefined;
    if (from && from.name !== agent.name) {
      list.push({
        key: `handoff:${thread.id}`,
        title: gt("{from} handed work to {to}", { from: from.label, to: agent.label }),
        visual: "handoff",
        thread,
      });
    }
    return list;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows a toast, an external system, once per new event
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(events.map((event) => event.key));
      return;
    }
    for (const event of events) {
      if (seen.current.has(event.key)) continue;
      seen.current.add(event.key);
      const ref = scopeThreadRef(event.thread.environmentId, event.thread.id);
      toastManager.add({
        type: "info",
        title: event.title,
        description: taskTitle(event.thread),
        data: { visual: event.visual },
        actionProps: {
          children: gt("Open"),
          onClick: () =>
            void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
        },
      });
    }
  }, [events, gt, navigate]);
  return null;
}
