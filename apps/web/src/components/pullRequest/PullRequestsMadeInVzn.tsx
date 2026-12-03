import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArchiveIcon, MessageSquareIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { formatEnvironmentQueryError } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { PullRequestListGhost } from "./PullRequestGhosts";
import {
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowGlyph,
  PullRequestRowLines,
} from "./PullRequestListRow";
import type { PullRequestRowTarget } from "./PullRequestRow";
import { PullRequestsUnavailableState } from "./PullRequestsUnavailableState";
import type { PullRequestMadeInVzn, usePullRequestsMadeInVzn } from "./usePullRequestsMadeInVzn";

function MadeInVznRow({
  entry: { environmentId, host, summary, threads },
  environmentLabel,
  selected,
  onSelect,
}: {
  entry: PullRequestMadeInVzn;
  environmentLabel: string | undefined;
  selected: boolean;
  onSelect: (entry: PullRequestRowTarget) => void;
}) {
  const gt = useGT();
  const { projectId, repository, number } = summary;
  return (
    <div
      className={cn(
        "rounded-md pb-1.5 [content-visibility:auto] [contain-intrinsic-block-size:84px]",
        selected ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect({ environmentId, projectId, host, repository, number })}
        className={cn(
          PULL_REQUEST_ROW_CLASS,
          "cursor-pointer px-3 pt-2.5 pb-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        )}
      >
        <PullRequestRowGlyph
          state={summary.state}
          isDraft={summary.isDraft ?? false}
          mergeability={summary.mergeability}
          baseBranch={summary.baseBranch}
          className="mt-0.75 self-start"
        />
        <PullRequestRowLines
          number={<span className={PULL_REQUEST_ROW_NUMBER_CLASS}>#{number}</span>}
          title={summary.title}
          meta={
            <>
              {summary.author ? <PullRequestRowAuthor actor={summary.author} /> : null}
              <span className="truncate">{repository}</span>
              {environmentLabel ? <span className="truncate">{environmentLabel}</span> : null}
            </>
          }
          updatedAt={summary.updatedAt}
        />
      </button>
      <div className="flex min-w-0 flex-wrap gap-1 pr-3 pl-9">
        {threads.map((thread) => (
          <Button
            key={thread.id}
            size="xs"
            variant="ghost-muted"
            className="max-w-64"
            render={
              thread.archivedAt === null ? (
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(scopeThreadRef(environmentId, thread.id))}
                  aria-label={gt("Open thread {title}", { title: thread.title })}
                />
              ) : (
                // An archived thread has no page of its own until it is restored there.
                <Link
                  to="/settings/archived"
                  aria-label={gt("Find archived thread {title}", { title: thread.title })}
                />
              )
            }
          >
            {thread.archivedAt === null ? (
              <MessageSquareIcon aria-hidden className="size-3 shrink-0" />
            ) : (
              <ArchiveIcon aria-hidden className="size-3 shrink-0" />
            )}
            <span className="truncate">{thread.title}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function PullRequestsMadeInVzn({
  list,
  environmentLabels,
  outdatedServers,
  filtered,
  selected,
  onSelect,
}: {
  list: ReturnType<typeof usePullRequestsMadeInVzn>;
  /** Only when rows come from more than one server, so each says which. */
  environmentLabels: ReadonlyMap<EnvironmentId, string> | null;
  /** Servers too old to answer. */
  outdatedServers: ReadonlyArray<string>;
  filtered: boolean;
  selected: {
    readonly environmentId: string | undefined;
    readonly repository: string;
    readonly host: string | undefined;
    readonly number: number;
  } | null;
  onSelect: (entry: PullRequestRowTarget) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { entries, failures, failed, failedDetail, pending, more, unreadable } = list;
  const failure = failures[0];
  const error =
    failure === undefined ? failedDetail : formatEnvironmentQueryError(failure.cause, resolve);
  return (
    <>
      {entries.length > 0 ? (
        <div className="space-y-0.5">
          {entries.map((entry) => {
            const { environmentId, host, summary } = entry;
            return (
              <MadeInVznRow
                key={`${environmentId} ${host}/${summary.repository}#${summary.number}`}
                entry={entry}
                environmentLabel={environmentLabels?.get(environmentId)}
                selected={
                  selected?.environmentId === environmentId &&
                  selected.repository === summary.repository &&
                  selected.host?.toLowerCase() === host.toLowerCase() &&
                  selected.number === summary.number
                }
                onSelect={onSelect}
              />
            );
          })}
        </div>
      ) : pending ? (
        <PullRequestListGhost rows={7} caption={gt("Loading pull requests…")} />
      ) : error ? (
        <PullRequestsUnavailableState error={error} onRetry={list.refresh} />
      ) : unreadable > 0 || more ? null : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {filtered
                ? gt("Nothing under these filters")
                : gt("No pull requests made in VZN yet")}
            </EmptyTitle>
            <EmptyDescription>
              <T>Pull requests your threads make or link appear here, open or merged.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {error && entries.length > 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>
            {failed > 0
              ? gt(
                  "{count, plural, one {{count} pull request could not be loaded: {error}} other {{count} pull requests could not be loaded: {error}}}",
                  { count: failed, error },
                )
              : gt("{error} Showing the last pull requests loaded.", { error })}
          </span>
          <Button size="xs" variant="outline" disabled={pending} onClick={list.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {unreadable > 0 ? (
        <p className="px-3 text-xs text-muted-foreground">
          {gt(
            "{count, plural, one {{count} pull request is not shown because it could not be read with the signed-in account.} other {{count} pull requests are not shown because they could not be read with the signed-in account.}}",
            { count: unreadable },
          )}
        </p>
      ) : null}
      {outdatedServers.length > 0 ? (
        <p className="px-3 text-xs text-muted-foreground">
          {gt("Update VZN on {servers} to see its pull requests here.", {
            servers: outdatedServers.join(", "),
          })}
        </p>
      ) : null}
      {more ? (
        <div className="flex justify-center py-3">
          <Button size="sm" variant="outline" disabled={pending} onClick={list.loadMore}>
            {pending ? gt("Loading...") : gt("Load more pull requests")}
          </Button>
        </div>
      ) : null}
    </>
  );
}
