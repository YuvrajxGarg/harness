import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, MessageSquareIcon, SendIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { useQuietThreadProjection } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { AgentFace } from "./AgentFace";
import {
  AGENT_STATE_TONE,
  formatElapsed,
  modelLabel,
  type AgentState,
  type TaskState,
  type VznAgent,
} from "./agents";
import type { CrewTreeNode } from "./crewTree";
import type { SidekickLook } from "./sidekicks/sidekicks";
import { useTaskLive } from "./useTaskLive";
import { ActivityPixel } from "./pixel/PixelIcon";
import { VERB_ACTIVITY } from "./pixel/pixelToolActivity";

const STATE_TONE: Record<TaskState, string> = {
  running: AGENT_STATE_TONE.working,
  queued: AGENT_STATE_TONE.working,
  "needs-you": AGENT_STATE_TONE["needs-you"],
  failed: AGENT_STATE_TONE.blocked,
  review: AGENT_STATE_TONE.idle,
  finished: AGENT_STATE_TONE.idle,
};

const FACE_STATE: Record<TaskState, AgentState> = {
  running: "working",
  queued: "working",
  "needs-you": "needs-you",
  failed: "blocked",
  review: "idle",
  finished: "idle",
};

function formatTokens(tokens: number) {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens);
}

/**
 * A sidekick's face: drawn a size smaller than its parent's in the same slot, with a dot in the
 * parent's colour at its corner, the "junior" mark that reads at any size.
 */
export function SidekickFace({
  look,
  parentHex,
  state = "idle",
  size = 20,
  animated = false,
}: {
  readonly look: SidekickLook;
  readonly parentHex: string;
  readonly state?: AgentState;
  readonly size?: number;
  readonly animated?: boolean;
}) {
  const inner = Math.round(size * 0.8);
  const dot = Math.max(4, Math.round(size * 0.28));
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      data-sidekick={look.name}
    >
      <AgentFace agent={look} state={state} size={inner} animated={animated} />
      <span
        aria-hidden
        className="absolute right-0 bottom-0 rounded-full ring-1 ring-background"
        style={{ width: dot, height: dot, backgroundColor: parentHex }}
      />
    </span>
  );
}

/** The face for any crew tree node: the agent, its sidekick, or a plain bot. */
export function CrewNodeFace({
  node,
  size = 18,
  animated = false,
}: {
  readonly node: Pick<CrewTreeNode, "look" | "agent" | "state">;
  readonly size?: number;
  readonly animated?: boolean;
}) {
  const state = FACE_STATE[node.state];
  if (node.look && node.agent) {
    return (
      <SidekickFace
        look={node.look}
        parentHex={node.agent.hex}
        state={state}
        size={size}
        animated={animated}
      />
    );
  }
  if (node.agent)
    return <AgentFace agent={node.agent} state={state} size={size} animated={animated} />;
  return (
    <BotIcon
      aria-hidden
      className="shrink-0 text-muted-foreground"
      style={{ width: size, height: size }}
    />
  );
}

function modelFacts(thread: EnvironmentThreadShell) {
  const selection = thread.modelSelection;
  const effort = selection.options?.find((option) => option.id === "effort")?.value;
  return {
    model: selection.model ? modelLabel(selection.model) : null,
    effort: typeof effort === "string" ? effort : null,
  };
}

function useTaskStateLabel() {
  const gt = useGT();
  return (state: TaskState) =>
    ({
      running: gt("Running"),
      queued: gt("Queued"),
      "needs-you": gt("Needs you"),
      failed: gt("Stopped on an error"),
      review: gt("In review"),
      finished: gt("Finished"),
    })[state];
}

/** Stops a running node: a native subagent through its parent's run, anything else directly. */
function StopButton({ node }: { readonly node: CrewTreeNode }) {
  const gt = useGT();
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const [stopping, setStopping] = useState(false);
  const parentId = node.thread.lineage.parentThreadId;
  const parentProjection = useQuietThreadProjection(
    node.native && parentId ? scopeThreadRef(node.thread.environmentId, parentId) : null,
  )?.projection;
  const subagent = parentProjection?.subagents.find(
    (agent) => agent.childThreadId === node.thread.id,
  );
  // Claude's SDK can stop a native task only by its id; without one, the subagent stays read-only.
  const canStop = node.native
    ? subagent !== undefined &&
      subagent.runId !== null &&
      subagent.driver === "claudeAgent" &&
      subagent.nativeTaskRef?.strength === "strong" &&
      subagent.nativeTaskRef.nativeId !== null
    : true;
  if (!canStop) return null;
  const stop = async () => {
    setStopping(true);
    const result = await interruptTurn({
      environmentId: node.thread.environmentId,
      input:
        node.native && subagent && parentId
          ? { threadId: parentId, subagentId: subagent.id }
          : { threadId: node.thread.id },
    });
    setStopping(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt("Could not stop {name}", { name: node.name }) });
    }
  };
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={gt("Stop {name}", { name: node.name })}
      disabled={stopping}
      onClick={() => void stop()}
    >
      {stopping ? <Spinner size="xs" /> : <SquareIcon className="size-3 fill-current" />}
    </Button>
  );
}

function MessageButton({
  node,
  onSend,
}: {
  readonly node: CrewTreeNode;
  readonly onSend: (
    thread: EnvironmentThreadShell,
    agent: VznAgent,
    text: string,
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const agent = node.agent;
  if (!agent) return null;
  const send = async () => {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    const sent = await onSend(node.thread, agent, message);
    setSending(false);
    if (sent) {
      setText("");
      setOpen(false);
    } else {
      toastManager.add({
        type: "error",
        title: gt("Could not message {name}", { name: node.name }),
      });
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Message {name}", { name: node.name })}
          />
        }
      >
        <MessageSquareIcon className="size-3" />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end">
        <form
          className="flex w-64 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <Input
            autoFocus
            size="sm"
            value={text}
            placeholder={gt("Message {name}", { name: node.name })}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            size="icon-sm"
            type="submit"
            disabled={sending || !text.trim()}
            aria-label={gt("Send")}
          >
            {sending ? <Spinner size="xs" /> : <SendIcon />}
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

/** Mounted only while the node runs, so its clock and thread subscription cost nothing at rest. */
function LiveFacts({ node }: { readonly node: CrewTreeNode }) {
  const gt = useGT();
  const live = useTaskLive(node.thread, true);
  const nowMs = useNowSecond();
  return (
    <>
      <span className="shrink-0 tabular-nums">
        {formatElapsed(node.thread.latestRun?.startedAt ?? node.thread.createdAt, nowMs)}
      </span>
      {live && live.tokens > 0 ? (
        <span className="shrink-0 tabular-nums">
          {gt("{tokens} tok", { tokens: formatTokens(live.tokens) })}
        </span>
      ) : null}
      {live && node.state === "running" ? (
        <ActivityPixel
          activity={VERB_ACTIVITY[live.verb]}
          seed={`${node.thread.id}:${live.detail}`}
          moving
        />
      ) : null}
      {live ? (
        <span className="min-w-0 flex-1 truncate text-foreground/70">
          {/* The readable status, never raw command output: the rail is always on screen. */}
          {live.detail}
        </span>
      ) : null}
    </>
  );
}

function CrewNodeRow({
  node,
  compact,
  onSend,
}: {
  readonly node: CrewTreeNode;
  readonly compact: boolean;
  readonly onSend?: (
    thread: EnvironmentThreadShell,
    agent: VznAgent,
    text: string,
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const stateLabel = useTaskStateLabel();
  const state = node.state;
  const live = state === "running" || state === "queued" || state === "needs-you";
  const { model, effort } = modelFacts(node.thread);
  const open = () =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(node.thread.environmentId, node.thread.id)),
    });
  return (
    <div
      className="group grid gap-0.5 rounded-md px-1.5 py-1 hover:bg-accent/60"
      data-crew-node={node.kind}
    >
      <div className="flex min-w-0 items-center gap-2">
        <CrewNodeFace node={node} size={compact ? 16 : 18} animated={live} />
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-1.5 text-left"
          onClick={open}
        >
          <span className="shrink-0 font-medium text-sm">{node.name}</span>
          {node.kind === "sidekick" && node.agent ? (
            <span className="shrink-0 text-2xs text-muted-foreground">
              {gt("for {agent}", { agent: node.agent.label })}
            </span>
          ) : null}
          {!compact ? (
            <span className="min-w-0 truncate text-muted-foreground text-xs">{node.title}</span>
          ) : null}
        </button>
        <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
          <span
            aria-hidden
            className="size-1.5 rounded-full"
            style={{ backgroundColor: STATE_TONE[state] }}
          />
          <span className={compact ? "sr-only" : undefined}>{stateLabel(state)}</span>
        </span>
        {live ? (
          <span className="flex shrink-0 items-center">
            {!node.native && onSend ? <MessageButton node={node} onSend={onSend} /> : null}
            <StopButton node={node} />
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-2 pl-6 text-2xs text-muted-foreground">
        {model ? (
          <span className="shrink-0">
            {model}
            {effort ? ` · ${effort}` : ""}
          </span>
        ) : null}
        {node.native ? (
          <span className="shrink-0">
            <T>native</T>
          </span>
        ) : null}
        {live ? <LiveFacts node={node} /> : null}
      </div>
    </div>
  );
}

/** Every agent with its subagents nested under it, each with its live state and controls. */
export function CrewTree({
  nodes,
  compact = false,
  onSend,
}: {
  readonly nodes: ReadonlyArray<CrewTreeNode>;
  readonly compact?: boolean;
  readonly onSend?: (
    thread: EnvironmentThreadShell,
    agent: VznAgent,
    text: string,
  ) => Promise<boolean>;
}) {
  if (nodes.length === 0) return null;
  return (
    <ul className="grid gap-0.5" role="tree">
      {nodes.map((node) => (
        <li key={node.key} role="treeitem" aria-expanded={node.children.length > 0 || undefined}>
          <CrewNodeRow node={node} compact={compact} {...(onSend ? { onSend } : {})} />
          {node.children.length > 0 ? (
            <div className="ml-3.5 border-l pl-2">
              <CrewTree nodes={node.children} compact={compact} {...(onSend ? { onSend } : {})} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
