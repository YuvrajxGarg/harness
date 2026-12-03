import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentId,
  ProjectId,
  type ScopedThreadRef,
  ThreadId,
  type VznArtifact,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import {
  type ArtifactViewerItem,
  artifactViewerBadge,
  artifactViewerItemKey,
  artifactViewerItemName,
  useArtifactViewerStore,
} from "../../artifactViewerStore";
import { cn } from "../../lib/utils";
import { readProject, readThreadShell, useProject } from "../../state/entities";
import { useRouteThreadRef } from "../../hooks/useRouteThreadRef";
import { usePrimarySettings } from "../../hooks/useSettings";
import { formatRelativeTimeLabel, formatShortTimestamp } from "../../timestampFormat";
import { ArtifactThumbnail } from "../chat/ArtifactTile";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProjectArtifacts, useSpaceReports } from "./artifacts/useArtifacts";
import { reportViewer } from "./leadCards";
import { spaceOfThread, useSpaceEntries, useSpaceProjectKeys } from "./SpaceParts";
import { listSpaces } from "./spaces";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { mergeSpaceOutputs, reportOutput, type SpaceOutput } from "./spaceOutputs";

export type { SpaceOutput };

const STRIP_PREVIEW = 1;
const NEW_FOR_MS = 24 * 60 * 60_000;

function artifactOutput(
  artifact: VznArtifact,
  environmentId: EnvironmentId,
  threadId: string,
): SpaceOutput {
  const item: ArtifactViewerItem = {
    kind: "artifact",
    threadRef: scopeThreadRef(environmentId, ThreadId.make(threadId)),
    projectId: artifact.projectId,
    artifactId: artifact.id,
    title: artifact.title,
    type: artifact.type,
    ...(artifact.language === undefined ? {} : { language: artifact.language }),
    createdAt: artifact.updatedAt,
  };
  return {
    key: artifactViewerItemKey(item),
    item,
    at: Date.parse(artifact.updatedAt) || 0,
    threadId,
  };
}

function useSpaceOutputs(
  environmentId: EnvironmentId,
  projectId: string | null,
  threads: ReadonlyArray<EnvironmentThreadShell> | null,
  host: EnvironmentThreadShell | undefined,
  hostThreadId: string,
) {
  const { artifacts } = useProjectArtifacts(environmentId, projectId);
  const { reports, truncated } = useSpaceReports(
    environmentId,
    threads === null ? null : projectId,
  );
  const recent = useArtifactViewerStore((state) => state.recent);
  const pinned = useArtifactViewerStore((state) => state.pinned);
  const threadIds = new Set(threads?.map((thread) => String(thread.id)));
  threadIds.add(hostThreadId);
  const root = useProject(
    projectId === null ? null : scopeProjectRef(environmentId, ProjectId.make(projectId)),
  )?.workspaceRoot;
  const inFolder = [host, ...(threads ?? [])].flatMap((thread) =>
    thread?.worktreePath === null ? [String(thread.id)] : [],
  );
  const outputs = mergeSpaceOutputs({
    artifacts: artifacts
      // A Space shows everything made in it, also by a thread that is archived or not listed.
      .filter(({ threadId }) => threads !== null || threadIds.has(threadId ?? hostThreadId))
      .map((artifact) =>
        artifactOutput(
          artifact,
          environmentId,
          artifact.threadId !== undefined && threadIds.has(artifact.threadId)
            ? artifact.threadId
            : hostThreadId,
        ),
      ),
    // Opened from the Space's folder, never from the copy in a thread's worktree.
    reports:
      root === undefined
        ? []
        : reports.map((report) =>
            reportOutput(report, scopeThreadRef(environmentId, ThreadId.make(hostThreadId)), root),
          ),
    recent,
    pinned,
    threadIds,
    folder: root === undefined ? undefined : { root, threadIds: new Set(inFolder) },
  });
  return { outputs, truncated };
}

/**
 * The one artifact source for a Space's right panel: the Threads strip and the Context list both
 * read this, so they always show the same outputs. `threads` is null when the chat is not in a Space.
 */
export function useSpaceOutputsForThread(threadRef: ScopedThreadRef): {
  readonly threads: EnvironmentThreadShell[] | null;
  readonly outputs: ReadonlyArray<SpaceOutput>;
  /** A limit hit while looking for report files, so some may be missing. */
  readonly truncated: boolean;
} {
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const entries = useSpaceEntries();
  // A Space with no orchestrator yet still has the threads started in its project.
  const threads =
    spaceOfThread(listSpaces(allThreads, spaceProjects), threadRef)?.threads ??
    entries.find(
      (entry) =>
        entry.project.environmentId === threadRef.environmentId &&
        entry.threads.some((thread) => thread.id === threadRef.threadId),
    )?.threads ??
    null;
  const host = allThreads.find(
    (thread) =>
      thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
  );
  const { outputs, truncated } = useSpaceOutputs(
    threadRef.environmentId,
    host?.projectId ?? null,
    threads,
    host,
    String(threadRef.threadId),
  );
  return { threads, outputs, truncated };
}

/** A file of the Space's folder as a thread's files viewer opens it. */
export function spaceFilePath(threadRef: ScopedThreadRef, relativePath: string): string {
  const shell = readThreadShell(threadRef);
  if (shell?.worktreePath == null) return relativePath;
  // A thread in a worktree reads the file where the Space keeps it.
  const project = readProject(scopeProjectRef(threadRef.environmentId, shell.projectId));
  return project ? `${project.workspaceRoot.replace(/\/+$/, "")}/${relativePath}` : relativePath;
}

/** Opens an output in the viewer; Markdown reports open in the files viewer, as their cards do. */
function openSpaceOutput(
  output: SpaceOutput,
  panelRef: ScopedThreadRef | null,
  viewerHost: ScopedThreadRef | null,
) {
  const { item } = output;
  if (output.oldPinKey !== undefined)
    useArtifactViewerStore.getState().movePin(output.oldPinKey, item);
  if (item.kind === "page" && reportViewer(item.path) === "files") {
    const ref = panelRef ?? item.threadRef;
    useRightPanelStore.getState().openFile(ref, spaceFilePath(ref, item.path));
    return;
  }
  useArtifactViewerStore.getState().open(viewerHost, item);
}

/** Under a list a scan limit may have left short. */
export function ListCutShort() {
  return (
    <p className="px-2 py-1 text-warning-foreground text-xs" data-list-cut-short>
      <T>List cut short: this folder holds too many files to show them all.</T>
    </p>
  );
}

/** The Context tab's list: the same outputs as the strip, as rows. */
export function SpaceArtifactRows(props: {
  readonly outputs: ReadonlyArray<SpaceOutput>;
  /** The thread whose panel lists them, where a Markdown report opens. */
  readonly threadRef?: ScopedThreadRef | null;
  readonly limit?: number;
}) {
  const gt = useGT();
  const viewerHost = useRouteThreadRef();
  const [showAll, setShowAll] = useState(false);
  const { outputs, limit } = props;
  if (outputs.length === 0) {
    return (
      <p className="px-2 py-1 text-muted-foreground text-xs">
        <T>Pages, documents and diagrams agents make here show up in this list.</T>
      </p>
    );
  }
  const visible = limit !== undefined && !showAll ? outputs.slice(0, limit) : outputs;
  return (
    <ul className="grid gap-0.5" data-artifacts-list>
      {visible.map((output) => (
        <li key={output.key}>
          <button
            type="button"
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-start hover:bg-muted/50"
            aria-label={gt("Open {name}", { name: artifactViewerItemName(output.item) })}
            onClick={() => openSpaceOutput(output, props.threadRef ?? null, viewerHost)}
          >
            <span className="shrink-0 rounded-xs bg-muted px-1 font-medium text-3xs text-muted-foreground">
              {artifactViewerBadge(output.item)}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">
              {artifactViewerItemName(output.item)}
            </span>
            <span className="shrink-0 text-muted-foreground text-xs">
              {formatRelativeTimeLabel(new Date(output.at).toISOString())}
            </span>
          </button>
        </li>
      ))}
      {limit !== undefined && outputs.length > limit ? (
        <li>
          <button
            type="button"
            className="px-2 py-1 text-muted-foreground text-xs hover:text-foreground"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? (
              <T>Show less</T>
            ) : (
              <T>
                Show <Var>{outputs.length - visible.length}</Var> more
              </T>
            )}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** The Threads home strip: recent outputs as thumbnails, newest first, with View all. */
export function SpaceArtifactsStrip(props: {
  readonly outputs: ReadonlyArray<SpaceOutput>;
  /** The thread whose panel shows the strip, where a Markdown report opens. */
  readonly threadRef?: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const viewerHost = useRouteThreadRef();
  const { timestampFormat } = usePrimarySettings();
  const viewed = useArtifactViewerStore((state) => state.viewed);
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  // Fixed when the strip mounts, so a badge does not flicker away under the reader.
  const [now] = useState(() => Date.now());
  if (props.outputs.length === 0) return null;
  const ordered = props.outputs;
  const shown = all ? ordered : ordered.slice(0, STRIP_PREVIEW);
  return (
    <section className="grid gap-1.5" data-space-artifacts>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1 justify-self-start rounded-md px-2.5 py-1 text-muted-foreground text-sm hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        <T>Artifacts</T>
        <ChevronDownIcon className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
      </button>
      {open ? (
        <div className={cn("grid grid-cols-2 gap-2 px-2.5")}>
          {shown.map((output) => {
            const fresh = !viewed.includes(output.key) && now - output.at < NEW_FOR_MS;
            return (
              <button
                key={output.key}
                type="button"
                className="group/strip relative grid gap-1 rounded-xl border border-border/70 bg-card p-1.5 text-start hover:bg-muted/40"
                aria-label={gt("Open {name}", { name: artifactViewerItemName(output.item) })}
                onClick={() => openSpaceOutput(output, props.threadRef ?? null, viewerHost)}
              >
                <ArtifactThumbnail item={output.item} width={128} height={64} />
                {fresh ? (
                  <span className="absolute start-2.5 top-2.5 rounded-xs bg-info px-1 py-px font-medium text-3xs text-white">
                    <T>New</T>
                  </span>
                ) : null}
                <span className="flex min-w-0 items-center gap-1 text-xs">
                  <span className="min-w-0 flex-1 truncate">
                    {artifactViewerItemName(output.item)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatShortTimestamp(new Date(output.at).toISOString(), timestampFormat)}
                  </span>
                </span>
              </button>
            );
          })}
          {ordered.length > STRIP_PREVIEW ? (
            <button
              type="button"
              className="flex min-h-24 items-center justify-center rounded-xl border border-border/70 border-dashed text-muted-foreground text-sm hover:bg-muted/40 hover:text-foreground"
              onClick={() => setAll((value) => !value)}
            >
              {all ? <T>Show fewer</T> : <T>View all</T>}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
