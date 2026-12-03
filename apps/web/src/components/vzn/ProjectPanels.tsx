import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ContextMenuItem, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  SearchIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { readLocalApi } from "../../localApi";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { canShareWithGuestAtom } from "../chat/guestShareAvailability";
import type { ThreadActionMenuId } from "../threadActionMenu.logic";
import { toastManager } from "../ui/toast";
import { useRouteThreadRef } from "../../hooks/useRouteThreadRef";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { useRightPanelStore } from "../../rightPanelStore";
import { formatShortTimestamp } from "../../timestampFormat";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { hasUnseenCompletion } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskState, taskTitle } from "./agents";
import { spaceOfThread, useSpaceProjectKeys, useSpaceThreadStatus } from "./SpaceParts";
import {
  listSpaces,
  SPACE_STATE_ORDER,
  spaceThreadState,
  type Space,
  type SpaceThreadState,
} from "./spaces";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useResolveThread } from "./useResolveThread";
import { useTaskLive } from "./useTaskLive";
import { BackgroundHintLabel } from "./VznParts";
import { ProjectContext } from "./ProjectContext";
import { ArtifactThumbnail } from "../chat/ArtifactTile";
import { useArtifactViewerStore } from "../../artifactViewerStore";
import {
  SpaceArtifactsStrip,
  type SpaceOutput,
  useSpaceOutputsForThread,
} from "./SpaceArtifactsStrip";

export { ProjectContext };

const IDLE_PREVIEW = 6;

const STATE_ICON: Record<SpaceThreadState, { icon: LucideIcon; tone: string }> = {
  "needs-you": { icon: CircleAlertIcon, tone: "text-warning" },
  // The loader ring must turn, as Spinner does; the row adds the visibility observer.
  working: { icon: LoaderCircleIcon, tone: "text-info motion-safe:visible-animate-spin" },
  review: { icon: CircleDashedIcon, tone: "text-violet-500" },
  done: { icon: CircleCheckIcon, tone: "text-success" },
};

function PullRequestChip({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const pr = thread.pullRequests.at(-1);
  if (!pr) return null;
  const snapshot = pr.snapshot;
  const { Icon, toneClassName } =
    PULL_REQUEST_STATE_PRESENTATION[
      snapshot === null ? "open" : snapshot.isDraft ? "draft" : snapshot.state
    ];
  return (
    <span className="flex items-center gap-2 text-muted-foreground text-xs">
      <span className="inline-flex items-center gap-1">
        <Icon className={cn("size-3.5", toneClassName)} />
        <span className="text-foreground tabular-nums">#{pr.number}</span>
      </span>
      {snapshot?.additions !== undefined && snapshot.deletions !== undefined ? (
        <span className="tabular-nums">
          <span className="text-success">+{snapshot.additions}</span>{" "}
          <span className="text-destructive">−{snapshot.deletions}</span>
        </span>
      ) : null}
    </span>
  );
}

function ThreadRow({
  thread,
  status,
  active,
  output,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly status: string;
  readonly active: boolean;
  /** The thread's latest output, shown as a thumbnail once it stops working. */
  readonly output?: SpaceOutput | undefined;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { agents } = useAgentWorkspace();
  const { timestampFormat } = usePrimarySettings();
  const resolve = useResolveThread();
  const viewerHost = useRouteThreadRef();
  const agent = agentForThread(thread, agents);
  const state = spaceThreadState(thread);
  const { icon: StateIcon, tone } = STATE_ICON[state];
  const unread = state !== "working" && hasUnseenCompletion(thread);
  // The same plain-words line as the Agents rail; only a running row subscribes to its thread.
  const live = useTaskLive(thread, taskState(thread) === "running");
  const settled = state === "review" || state === "done";
  return (
    <li className="group/row relative">
      <button
        type="button"
        data-active={active}
        className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-start hover:bg-muted/50 data-[active=true]:bg-muted"
        onClick={onOpen}
      >
        <StateIcon
          ref={state === "working" ? observeVisibleAnimation : undefined}
          className={cn("mt-0.5 size-4 shrink-0", tone)}
          aria-label={state}
        />
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm">{taskTitle(thread)}</span>
            {agent ? <AgentFace agent={agent} size={14} /> : null}
          </span>
          <span
            className={cn(
              "text-xs [overflow-wrap:anywhere]",
              settled ? "line-clamp-1" : "line-clamp-2",
              state === "needs-you" ? "text-warning-foreground" : "text-muted-foreground",
            )}
          >
            {live?.detail ?? status}
          </span>
          {settled && output ? (
            <span
              role="presentation"
              className="mt-0.5 justify-self-start"
              onClick={(event) => {
                event.stopPropagation();
                useArtifactViewerStore.getState().open(viewerHost, output.item);
              }}
            >
              <ArtifactThumbnail item={output.item} width={128} height={72} />
            </span>
          ) : null}
          <PullRequestChip thread={thread} />
          <BackgroundHintLabel thread={thread} />
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5 text-muted-foreground text-xs group-hover/row:invisible">
          {formatShortTimestamp(thread.updatedAt, timestampFormat)}
          {unread ? (
            <span aria-label={gt("New")} className="size-1.5 rounded-full bg-info" />
          ) : null}
        </span>
      </button>
      {state === "review" || state === "done" ? (
        <span className="invisible absolute top-1.5 right-1.5 group-hover/row:visible">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={state === "done" ? gt("Reopen") : gt("Mark finished")}
            onClick={() => void resolve(thread, state !== "done")}
          >
            {state === "done" ? <RotateCcwIcon /> : <CheckIcon />}
          </Button>
        </span>
      ) : null}
    </li>
  );
}

function BoardSection({
  title,
  count,
  defaultOpen,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly defaultOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="grid gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1 justify-self-start rounded-md px-2.5 py-1 text-muted-foreground text-sm hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        {title} · <span className="tabular-nums">{count}</span>
        <ChevronDownIcon className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
      </button>
      {open ? children : null}
    </section>
  );
}

/** A Space's threads by what they need: you first, then working, idle and done. */
export function SpaceThreadBoard({
  threads,
  activeThreadId,
  outputs,
  threadRef,
  onOpen,
}: {
  readonly threads: Space["threads"];
  readonly activeThreadId?: string | undefined;
  /** What the threads made, newest first; shows the Artifacts strip and row thumbnails. */
  readonly outputs?: ReadonlyArray<SpaceOutput> | undefined;
  /** The thread whose panel shows the board. */
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const statusOf = useSpaceThreadStatus();
  const [query, setQuery] = useState("");
  const [allIdle, setAllIdle] = useState(false);
  const labels: Record<SpaceThreadState, string> = {
    "needs-you": gt("Waiting for you"),
    working: gt("Working"),
    review: gt("Idle"),
    done: gt("Resolved"),
  };
  const latestOutput = new Map<string, SpaceOutput>();
  for (const output of outputs ?? []) {
    if (!latestOutput.has(output.threadId)) latestOutput.set(output.threadId, output);
  }
  const search = query.trim().toLowerCase();
  const rows = threads.map((thread) => ({ thread, status: statusOf(thread) }));
  const shown =
    search === ""
      ? rows
      : rows.filter(({ thread, status }) =>
          `${taskTitle(thread)} ${status}`.toLowerCase().includes(search),
        );
  return (
    <div className="grid gap-3">
      <label className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          value={query}
          aria-label={gt("Search threads")}
          placeholder={gt("Search threads")}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
        />
      </label>
      {outputs && search === "" ? (
        <SpaceArtifactsStrip outputs={outputs} threadRef={threadRef ?? null} />
      ) : null}
      {threads.length === 0 ? (
        <p className="px-3 py-6 text-center text-muted-foreground text-sm">
          <T>
            Ask the orchestrator something and it opens a thread for each part. They show up here,
            not in your chats.
          </T>
        </p>
      ) : shown.length === 0 ? (
        <p className="px-3 py-2 text-muted-foreground text-sm">
          <T>No threads match.</T>
        </p>
      ) : (
        SPACE_STATE_ORDER.map((state) => {
          const group = shown
            .filter(({ thread }) => spaceThreadState(thread) === state)
            .toSorted((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
          if (group.length === 0) return null;
          const capped =
            state === "review" && !allIdle && search === "" ? group.slice(0, IDLE_PREVIEW) : group;
          return (
            <BoardSection
              key={state}
              title={labels[state]}
              count={group.length}
              defaultOpen={state !== "done" || search !== ""}
            >
              <ul className="grid gap-0.5">
                {capped.map(({ thread, status }) => (
                  <ThreadRow
                    key={thread.id}
                    thread={thread}
                    status={status}
                    active={thread.id === activeThreadId}
                    output={latestOutput.get(String(thread.id))}
                    onOpen={() => onOpen(thread)}
                  />
                ))}
              </ul>
              {capped.length < group.length ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="justify-self-center"
                  onClick={() => setAllIdle(true)}
                >
                  <T>Show more</T>
                </Button>
              ) : null}
            </BoardSection>
          );
        })
      )}
    </div>
  );
}

/** The board's order without a search: what needs you first, newest first within a group. */
function orderSpaceThreads(threads: Space["threads"]) {
  return threads.toSorted(
    (a, b) =>
      SPACE_STATE_ORDER.indexOf(spaceThreadState(a)) -
        SPACE_STATE_ORDER.indexOf(spaceThreadState(b)) || b.updatedAt.localeCompare(a.updatedAt),
  );
}

type SpaceThreadMenuId = "previous" | "next" | "open-main" | "resolve" | ThreadActionMenuId;

// The thread menu's actions a Space thread keeps, in Claude's order; the rest stay on the main view.
const SPACE_THREAD_MENU_ACTIONS: ReadonlyArray<ThreadActionMenuId> = [
  "share-guest",
  "rename",
  "pin",
  "unpin",
  "snooze",
  "unsnooze",
  "delete",
];

/**
 * A Space thread opened in the Threads tab: back to the list, its title, resolve, and its menu.
 * Renders nothing for a thread outside a Space, so other side threads keep their own chrome.
 */
export function SpaceThreadPaneHeader({
  parentRef,
  thread,
  onBack,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const resolve = useResolveThread();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState(false);
  const threadRef = thread === null ? null : scopeThreadRef(thread.environmentId, thread.id);
  const { readMenu } = useThreadActionMenu({
    threadRef,
    projectCwd: null,
    onStartRename: () => setRenaming(true),
    canShareWithGuest: useAtomValue(canShareWithGuestAtom(parentRef.environmentId)),
  });
  if (thread === null || threadRef === null) return null;
  const space = spaceOfThread(listSpaces(allThreads, spaceProjects), parentRef);
  if (!space || !space.threads.some((candidate) => candidate.id === thread.id)) return null;
  const done = spaceThreadState(thread) === "done";
  const ordered = orderSpaceThreads(space.threads);
  const index = ordered.findIndex((candidate) => candidate.id === thread.id);
  const previous = ordered[index - 1];
  const next = ordered[index + 1];

  const commitRename = (title: string) => {
    setRenaming(false);
    const trimmed = title.trim();
    if (trimmed === "" || trimmed === thread.title) return;
    void updateThreadMetadata({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, title: trimmed },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt("Failed to rename thread"),
          ...(error instanceof Error ? { description: error.message } : {}),
        });
      }
    });
  };

  const openMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const api = readLocalApi();
    const menu = readMenu();
    if (!api || !menu) return;
    const kept = SPACE_THREAD_MENU_ACTIONS.flatMap((id) =>
      menu.items.filter((item) => item.id === id),
    ).map((item) =>
      item.id === "rename" || item.id === "delete" ? { ...item, separatorBefore: true } : item,
    );
    const items: ContextMenuItem<SpaceThreadMenuId>[] = [
      { id: "previous", label: gt("Previous thread"), disabled: previous === undefined },
      { id: "next", label: gt("Next thread"), disabled: next === undefined },
      { id: "open-main", label: gt("Open in main view"), separatorBefore: true },
      ...kept.filter((item) => item.id !== "delete"),
      { id: "resolve", label: done ? gt("Reopen") : gt("Mark finished"), icon: "circle-check" },
      ...kept.filter((item) => item.id === "delete"),
    ];
    const rect = event.currentTarget.getBoundingClientRect();
    void settlePromise(() =>
      api.contextMenu.show(
        items,
        { x: rect.right - 200, y: rect.bottom + 4 },
        contextMenuSourceOf(event),
      ),
    ).then(async (clicked) => {
      if (clicked._tag === "Failure" || clicked.value === null) return;
      switch (clicked.value) {
        case "previous":
          if (previous) useRightPanelStore.getState().openSpaceThread(parentRef, previous.id);
          return;
        case "next":
          if (next) useRightPanelStore.getState().openSpaceThread(parentRef, next.id);
          return;
        case "open-main":
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(threadRef),
          });
          return;
        case "resolve":
          await resolve(thread, !done);
          return;
        default:
          await menu.run(clicked.value);
      }
    });
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2">
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label={gt("Back to threads")}
        onClick={onBack}
      >
        <ChevronLeftIcon />
      </Button>
      {renaming ? (
        <input
          aria-label={gt("Thread title")}
          defaultValue={thread.title}
          className="min-w-0 flex-1 rounded-md bg-background px-1.5 py-0.5 text-sm outline-none ring-1 ring-ring"
          ref={(element) => {
            element?.focus();
            element?.select();
          }}
          onBlur={(event) => commitRename(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              event.currentTarget.value = thread.title;
              event.currentTarget.blur();
            }
          }}
        />
      ) : (
        <h2
          className="min-w-0 flex-1 truncate text-sm text-muted-foreground"
          onDoubleClick={() => setRenaming(true)}
        >
          {taskTitle(thread)}
        </h2>
      )}
      <Button
        size="icon-sm"
        variant={done ? "ghost" : "ghost-muted"}
        aria-label={done ? gt("Reopen") : gt("Mark finished")}
        aria-pressed={done}
        onClick={() => void resolve(thread, !done)}
      >
        <CircleCheckIcon className={done ? "text-success" : undefined} />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label={gt("Thread actions")}
        onClick={openMenu}
      >
        <EllipsisIcon />
      </Button>
    </div>
  );
}

/** How many of the Space's threads are waiting for you, as Claude counts them on the Threads tab. */
export function SpaceThreadsWaitingCount({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const space = spaceOfThread(listSpaces(allThreads, spaceProjects), threadRef);
  const waiting =
    space?.threads.filter((thread) => spaceThreadState(thread) === "needs-you").length ?? 0;
  if (waiting === 0) return null;
  return (
    <span className="ms-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-info px-1 font-medium text-3xs text-white tabular-nums">
      {waiting}
    </span>
  );
}

/** The Space's threads beside its orchestrator; one opens in the panel with its own composer. */
export function ProjectThreadsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { threads, outputs } = useSpaceOutputsForThread(threadRef);
  if (!threads) {
    return (
      <p className="px-3 py-6 text-center text-muted-foreground text-sm">
        <T>This chat is not part of a Space.</T>
      </p>
    );
  }
  return (
    <div className="h-full overflow-y-auto p-2">
      <SpaceThreadBoard
        threads={threads}
        outputs={outputs}
        threadRef={threadRef}
        activeThreadId={threadRef.threadId}
        onOpen={(thread) =>
          thread.id === threadRef.threadId
            ? undefined
            : useRightPanelStore.getState().openSpaceThread(threadRef, thread.id)
        }
      />
    </div>
  );
}

export function ProjectContextPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const host = allThreads.find(
    (thread) =>
      thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
  );
  if (!host) return null;
  return (
    <div className="h-full overflow-y-auto p-3">
      <ProjectContext
        environmentId={host.environmentId}
        projectId={host.projectId}
        threadRef={threadRef}
      />
    </div>
  );
}
