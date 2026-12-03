import type { ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckCircle2Icon, CircleIcon, ListChecksIcon } from "lucide-react";
import { use } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  STATUS_SECTIONS,
  statusRows,
  statusSummary,
  type StatusEntry,
  type StatusSection,
} from "./statusList";
import { inSameProject } from "./replyThreads";
import { LANE_ICON, useOpenThread } from "./VznReplyThread";
import { LANE_LABEL } from "./VznUpdateCards";

/**
 * A live card of a Space's threads: one line and a count, then Still working, Waiting for you,
 * Parked and Done. Each row shows its thread's state now and strikes through once it finishes.
 */
export function VznLiveStatusCard(props: {
  readonly entries: ReadonlyArray<StatusEntry>;
  /** The lead's own line; without one the card writes it from the rows. */
  readonly summary?: string | null | undefined;
  /** The server listed these threads, as on a Space update, so each links even before it loads. */
  readonly trusted?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const open = useOpenThread();
  const ctx = use(TimelineRowCtx);
  const shells = useQuietThreadShells();
  const current = useQuietThreadShell(ctx.threadRef);
  const ids = new Set(props.entries.map((entry) => entry.threadId));
  const live = new Map(
    shells
      .filter(
        (shell) =>
          shell.environmentId === ctx.activeThreadEnvironmentId &&
          ids.has(shell.id) &&
          inSameProject(shell, current),
      )
      .map((shell) => [shell.id as string, shell] as const),
  );
  const rows = statusRows(props.entries, live);
  const summary = statusSummary(rows);
  const heading: Record<StatusSection, string> = {
    working: gt("Still working"),
    waiting: gt("Waiting for you"),
    parked: gt("Parked"),
    done: gt("Done"),
  };
  const line =
    props.summary?.trim() ||
    (summary.kind === "needs-you"
      ? gt("{count, plural, one {One thread needs you.} other {{count} threads need you.}}", {
          count: summary.count,
        })
      : summary.kind === "moving"
        ? gt(
            "{count, plural, one {One thing is moving and nothing needs you right now.} other {{count} things are moving and nothing needs you right now.}}",
            { count: summary.count },
          )
        : gt("Nothing is running and nothing needs you right now."));
  return (
    <article
      className="mt-2 grid animate-step-in gap-3 rounded-xl border border-border/70 bg-card/60 px-3.5 py-3 motion-reduce:animate-none"
      data-live-status=""
      aria-label={line}
    >
      <div className="flex min-w-0 items-start gap-2">
        <ListChecksIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1" data-thread-find-text="true">
          <p className="wrap-anywhere font-medium text-sm">{line}</p>
          <p className="text-muted-foreground text-xs">
            {gt("{count, plural, one {{count} thread} other {{count} threads}}", {
              count: rows.length,
            })}
          </p>
        </div>
      </div>
      {STATUS_SECTIONS.map((section) => {
        const sectionRows = rows.filter((row) => row.section === section);
        if (sectionRows.length === 0) return null;
        return (
          <section key={section} className="grid gap-1.5" data-live-status-section={section}>
            <h4 className="text-muted-foreground text-xs">{heading[section]}</h4>
            <ul className="grid gap-1.5">
              {sectionRows.map((row) => {
                const Icon =
                  row.lane !== null
                    ? LANE_ICON[row.lane]
                    : row.section === "done"
                      ? CheckCircle2Icon
                      : CircleIcon;
                const name = row.title ?? row.note ?? gt("Thread");
                return (
                  <li
                    key={row.threadId}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2"
                    data-live-status-row={row.threadId}
                    data-finished={row.finished ? "" : undefined}
                  >
                    <div className="flex min-w-0 flex-1 basis-48 items-start gap-2">
                      <Icon
                        className={cn(
                          "mt-0.5 size-3.5 shrink-0 text-muted-foreground",
                          row.lane === "working" &&
                            "animate-spin text-info motion-reduce:animate-none",
                          row.lane === "waiting" && "text-warning",
                          row.lane === "finished" && "text-success",
                        )}
                        aria-hidden
                      />
                      <div
                        className={cn(
                          "wrap-anywhere min-w-0 text-xs",
                          row.finished && "text-muted-foreground line-through",
                        )}
                        data-thread-find-text="true"
                      >
                        <p className="font-medium">{name}</p>
                        {row.title !== null && row.note !== null ? (
                          <p className="text-muted-foreground">{row.note}</p>
                        ) : null}
                      </div>
                    </div>
                    {row.lane === null ? null : (
                      <Badge variant="outline" size="sm">
                        {m(LANE_LABEL[row.lane])}
                      </Badge>
                    )}
                    {row.linked || props.trusted === true ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => open(row.threadId as ThreadId)}
                        aria-label={gt("Open thread: {title}", { title: name })}
                      >
                        {gt("Open thread")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </article>
  );
}
