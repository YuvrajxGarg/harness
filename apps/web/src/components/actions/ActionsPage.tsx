import type { ActionsJob, EnvironmentId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { CirclePlayIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import {
  refreshActionsJobs,
  refreshActionsLists,
  useActionsJobs,
  useActionsJobsOf,
  useActionsLists,
} from "~/state/actions";
import { useEnvironments } from "~/state/environments";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { taskTitle } from "../vzn/agents";
import {
  ACTIONS_STATUS_FILTERS,
  emptyReason,
  estimateSource,
  filterChoices,
  filterRuns,
  groupRuns,
  isLive,
  isLowQuota,
  isUnfinished,
  liveRuns,
  lowestQuota,
  mergeRuns,
  NO_THREAD,
  pollDelay,
  rateLimitEnd,
  repositoryProblems,
  runTarget,
  type ActionsSearch,
} from "./actions.logic";
import { ActionsRunDetail } from "./ActionsRunDetail";
import { ActionsTestsView } from "./ActionsTestsView";
import { ActionsRunList } from "./ActionsRunList";
import {
  useActionsClock,
  useActionsPoll,
  useActionsReturn,
  usePageVisible,
} from "./useActionsClock";

const EVERY = "";
const STATUS_FILTER_LABELS = {
  running: msg("Running", { $context: "workflow run status" }),
  failed: msg("Failed", { $context: "workflow run status" }),
  passed: msg("Passed", { $context: "workflow run status" }),
  cancelled: msg("Cancelled", { $context: "workflow run status" }),
} as const;
const RETURN_READ_AFTER_MS = 10_000;

interface FilterOption {
  readonly value: string;
  readonly label: string;
}

function ActionsFilter({
  label,
  every,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly every: string;
  readonly value: string | undefined;
  readonly options: ReadonlyArray<FilterOption>;
  readonly onChange: (value: string | undefined) => void;
}) {
  const items = [{ value: EVERY, label: every }, ...options];
  return (
    <div className="min-w-32 flex-1 @3xl/actions:max-w-60">
      <Select
        items={items}
        value={value ?? EVERY}
        onValueChange={(next) => onChange(next === null || next === EVERY ? undefined : next)}
      >
        <SelectTrigger aria-label={label} size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function ActionsEmpty({
  title,
  children,
  action,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <Empty
      className="min-h-0 justify-center-safe overflow-y-auto scrollbar-gutter-both"
      role="status"
    >
      <EmptyMedia variant="icon">
        <CirclePlayIcon aria-hidden />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children === undefined ? null : <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
      {action === undefined ? null : <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

const clockTime = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function Notice({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-1 border-b border-warning/30 bg-warning-surface px-4 py-2 text-xs"
    >
      {children}
    </div>
  );
}

export function ActionsPage() {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate({ from: "/actions" });
  const search = useSearch({ from: "/_chat/actions" });
  const { environments } = useEnvironments();
  const ready = environments.filter((environment) => environment.serverConfig !== null);
  const capable = ready.filter(
    (environment) => environment.serverConfig?.environment.capabilities.actions === true,
  );
  const outdated = ready.filter((environment) => !capable.includes(environment));
  const capableIds: ReadonlyArray<EnvironmentId> = capable.map(
    (environment) => environment.environmentId,
  );
  const testsView = search.view === "tests";
  const testsIds: ReadonlyArray<EnvironmentId> = ready
    .filter(
      (environment) => environment.serverConfig?.environment.capabilities.actionsTests === true,
    )
    .map((environment) => environment.environmentId);

  const answers = useActionsLists(capableIds);
  const runs = mergeRuns(answers);
  const visible = usePageVisible();
  const anyUnfinished = runs.some((run) => isUnfinished(run.status));
  const now = useActionsClock(!visible ? null : anyUnfinished ? 1_000 : 30_000);
  const anyLive = runs.some((run) => isLive(run, now));

  const shown = filterRuns(runs, search);
  const ordered = groupRuns(shown).flatMap((group) => group.runs);
  const asked =
    search.run === undefined ? null : (runs.find((run) => run.key === search.run) ?? null);
  const selected = asked ?? ordered[0] ?? null;
  const missing = search.run !== undefined && asked === null;

  const live = liveRuns(runs, selected, now);
  const liveJobs = useActionsJobsOf(live.map(runTarget));
  const jobs = useActionsJobs(selected === null ? null : runTarget(selected));
  const estimateRun = selected === null ? null : estimateSource(runs, selected, now);
  const estimateJobs = useActionsJobs(estimateRun === null ? null : runTarget(estimateRun));
  const jobsByRun = new Map<string, ReadonlyArray<ActionsJob>>(
    live.flatMap((run, index) => {
      const read = liveJobs[index];
      return read == null ? [] : [[run.key, read.jobs] as const];
    }),
  );

  const quota = lowestQuota(answers, now);
  const limitedUntil = rateLimitEnd(answers);
  const pace = { visible, now, quota, retryAt: limitedUntil };
  // The tests view asks only for tests.
  useActionsPoll(testsView ? null : pollDelay("list", { ...pace, live: anyLive }), () =>
    refreshActionsLists(capableIds, { force: false }),
  );
  // The last read of a finished run's jobs may still show one running.
  const trailing =
    selected !== null &&
    !isUnfinished(selected.status) &&
    (jobs.data?.jobs.some((job) => isUnfinished(job.status)) ?? false);
  useActionsPoll(
    testsView ? null : pollDelay("jobs", { ...pace, live: live.length > 0 || trailing }),
    () => {
      for (const run of live) refreshActionsJobs(runTarget(run));
      if (trailing) refreshActionsJobs(runTarget(selected));
    },
  );
  const updatedAt = Math.max(
    0,
    ...answers.flatMap(({ data }) =>
      (data?.repositories ?? []).flatMap(({ readAt }) => (readAt === null ? [] : [readAt])),
    ),
  );
  const askedAt = Math.max(0, ...answers.map((answer) => answer.updatedAt));
  const reading = answers.some((answer) => answer.isPending);
  useActionsReturn(() => {
    if (!reading && Date.now() - askedAt >= RETURN_READ_AFTER_MS) {
      refreshActionsLists(capableIds, { force: false });
    }
  });
  const refresh = () => {
    refreshActionsLists(capableIds, { force: true });
    if (selected !== null) refreshActionsJobs(runTarget(selected));
  };

  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const update = (patch: Partial<ActionsSearch>) =>
    navigate({ search: (current) => ({ ...current, ...patch }), replace: true });
  const select = (key: string) => {
    void navigate({ search: (current) => ({ ...current, run: key }) }).then(() => {
      // On a narrow page the run replaces the list, so the reader moves with it.
      if (listRef.current?.offsetParent === null) headingRef.current?.focus();
    });
  };
  const back = () => {
    const key = selected?.key;
    void navigate({ search: (current) => ({ ...current, run: undefined }) }).then(() => {
      const row = [
        ...(listRef.current?.querySelectorAll<HTMLElement>("[data-run-row]") ?? []),
      ].find((element) => element.dataset.runRow === key);
      row?.focus();
    });
  };

  const choices = filterChoices(runs, search);
  const filtered =
    search.repository !== undefined ||
    search.branch !== undefined ||
    search.status !== undefined ||
    search.thread !== undefined;
  const problems = repositoryProblems(answers);
  const reason = capable.length === 0 ? null : emptyReason(answers, runs);
  const answerError = answers.find(({ error }) => error !== null)?.error ?? null;
  const runningCount = runs.filter((run) => isLive(run, now)).length;

  const retry = (
    <Button size="sm" variant="outline" onClick={refresh} disabled={reading}>
      <RefreshIcon size="sm" refreshing={reading} />
      <T>Retry</T>
    </Button>
  );
  const settings = (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void navigate({ to: "/settings/source-control" })}
    >
      <T>Open source control settings</T>
    </Button>
  );

  const body: ReactNode =
    testsView && ready.length > 0 ? (
      <ActionsTestsView
        environmentIds={testsIds}
        selected={search.tests}
        grouped={search.group === "folders"}
        onGroupedChange={(grouped) => void update({ group: grouped ? "folders" : undefined })}
        onSelect={(tests) => void update({ tests })}
      />
    ) : ready.length === 0 ? (
      <ActionsEmpty title={gt("Not connected")}>
        <T>Actions shows here once VZN reaches its server.</T>
      </ActionsEmpty>
    ) : capable.length === 0 ? (
      <ActionsEmpty title={gt("Actions needs a newer VZN server")}>
        <T>Update the VZN server of this environment to see its workflow runs.</T>
      </ActionsEmpty>
    ) : reason === "loading" ? (
      <div
        role="status"
        className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Spinner size="sm" />
        <T>Reading workflow runs…</T>
      </div>
    ) : reason === "failed" ? (
      <ActionsEmpty title={gt("Could not read workflow runs")} action={retry}>
        {answerError ?? problems[0]?.error.detail ?? null}
      </ActionsEmpty>
    ) : reason === "signed-out" ? (
      <ActionsEmpty title={gt("Sign in to GitHub")} action={settings}>
        <T>VZN reads workflow runs with your GitHub account, and it is not signed in.</T>
      </ActionsEmpty>
    ) : reason === "rate-limited" ? (
      <ActionsEmpty title={gt("GitHub's hourly limit is used up")} action={retry}>
        {limitedUntil === null || limitedUntil <= now ? (
          <T>Runs show here once GitHub allows more reads.</T>
        ) : (
          <T>
            Runs show here after <Var>{clockTime(limitedUntil)}</Var>.
          </T>
        )}
      </ActionsEmpty>
    ) : reason === "no-access" ? (
      <ActionsEmpty title={gt("No access to these runs")} action={settings}>
        {problems[0]?.error.detail ?? null}
      </ActionsEmpty>
    ) : reason === "no-repositories" ? (
      <ActionsEmpty title={gt("No GitHub repositories")}>
        <T>Add a project with a GitHub repository to see its workflow runs.</T>
      </ActionsEmpty>
    ) : reason === "no-runs" ? (
      <ActionsEmpty title={gt("No workflow runs yet")}>
        <T>Runs of your projects' GitHub Actions show here.</T>
      </ActionsEmpty>
    ) : shown.length === 0 && asked === null ? (
      <ActionsEmpty
        title={gt("No runs match these filters")}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void update({
                repository: undefined,
                branch: undefined,
                status: undefined,
                thread: undefined,
                run: undefined,
              })
            }
          >
            <T>Clear filters</T>
          </Button>
        }
      />
    ) : (
      <div className="flex min-h-0 flex-1">
        <div
          ref={listRef}
          className={cn(
            "min-h-0 w-full min-w-0 overflow-y-auto @3xl/actions:block @3xl/actions:w-2/5 @3xl/actions:max-w-md @3xl/actions:border-r @3xl/actions:border-border",
            search.run !== undefined && "hidden",
          )}
        >
          {shown.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              <T>No runs match these filters.</T>
            </p>
          ) : (
            <ActionsRunList
              runs={shown}
              selectedKey={missing ? null : (selected?.key ?? null)}
              jobsByRun={jobsByRun}
              now={now}
              onSelect={select}
            />
          )}
        </div>
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-y-auto @3xl/actions:block",
            search.run === undefined && "hidden",
          )}
        >
          {missing ? (
            <ActionsEmpty
              title={gt("This run is not in the list")}
              action={
                <Button size="sm" variant="outline" onClick={back}>
                  <T>All runs</T>
                </Button>
              }
            >
              <T>VZN shows the newest 30 runs of each repository.</T>
            </ActionsEmpty>
          ) : selected === null ? null : (
            <ActionsRunDetail
              key={`${selected.key}/${selected.attempt}`}
              run={selected}
              jobs={jobs.data?.jobs ?? null}
              truncated={jobs.data?.truncated ?? false}
              jobsError={jobs.error}
              onRetryJobs={jobs.refresh}
              estimateRun={estimateRun}
              estimates={estimateJobs.data?.jobs ?? null}
              now={now}
              headingRef={headingRef}
              onBack={back}
            />
          )}
        </div>
      </div>
    );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="@container/actions flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <nav
            aria-label={gt("Pull requests and Actions")}
            className="flex shrink-0 items-center gap-0.5 rounded-lg bg-input/40 p-0.5 [-webkit-app-region:no-drag]"
          >
            <Button
              size="sm"
              variant="ghost-muted"
              onClick={() =>
                void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() })
              }
            >
              <T>Pull requests</T>
            </Button>
            <Button
              size="sm"
              variant={testsView ? "ghost-muted" : "secondary"}
              aria-current={testsView ? undefined : "page"}
              onClick={
                testsView ? () => void update({ view: undefined, tests: undefined }) : undefined
              }
            >
              <T context="GitHub Actions, the page of workflow runs">Actions</T>
              {runningCount > 0 ? (
                <span className="hidden text-info-foreground @lg/actions:inline">
                  {gt("{count} running", { count: runningCount })}
                </span>
              ) : null}
            </Button>
            <Button
              size="sm"
              variant={testsView ? "secondary" : "ghost-muted"}
              aria-current={testsView ? "page" : undefined}
              onClick={() => void update({ view: "tests", run: undefined })}
            >
              <T context="agents' test runs, live">Tests</T>
            </Button>
          </nav>
          <h1 className="sr-only">
            <T context="GitHub Actions, the page of workflow runs">Actions</T>
          </h1>
          <div className="min-w-0 flex-1" />
          {updatedAt > 0 ? (
            <span className="hidden truncate text-xs text-muted-foreground @lg/actions:block">
              <T>
                Updated{" "}
                <Var>
                  {formatRelativeTimeLabel(new Date(updatedAt).toISOString(), now, resolve)}
                </Var>
              </T>
            </span>
          ) : null}
          <div className="[-webkit-app-region:no-drag]">
            <Button
              size="icon"
              variant="ghost"
              aria-label={gt("Refresh workflow runs")}
              onClick={refresh}
              disabled={reading || capable.length === 0}
            >
              <RefreshIcon size="md" refreshing={reading} />
            </Button>
          </div>
        </WorkspacePageHeader>
        {runs.length > 0 && !testsView ? (
          <div
            role="group"
            aria-label={gt("Filters")}
            className="flex flex-wrap gap-2 border-y border-border px-4 py-2"
          >
            <ActionsFilter
              label={gt("Filter by repository")}
              every={gt("Every repository")}
              value={search.repository}
              options={choices.repositories.map((value) => ({ value, label: value }))}
              onChange={(repository) => void update({ repository, branch: undefined })}
            />
            <ActionsFilter
              label={gt("Filter by branch")}
              every={gt("Every branch")}
              value={search.branch}
              options={choices.branches.map((value) => ({ value, label: value }))}
              onChange={(branch) => void update({ branch })}
            />
            <ActionsFilter
              label={gt("Filter by status")}
              every={gt("Every status")}
              value={search.status}
              options={ACTIONS_STATUS_FILTERS.map((value) => ({
                value,
                label: resolve(STATUS_FILTER_LABELS[value]),
              }))}
              onChange={(next) =>
                void update({ status: ACTIONS_STATUS_FILTERS.find((status) => status === next) })
              }
            />
            <ActionsFilter
              label={gt("Filter by thread")}
              every={gt("Every thread")}
              value={search.thread}
              options={[
                ...choices.threads.map(({ key, title }) => ({
                  value: key,
                  label: taskTitle({ title }),
                })),
                { value: NO_THREAD, label: gt("No VZN thread") },
              ]}
              onChange={(thread) => void update({ thread })}
            />
            {filtered ? (
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() =>
                  void update({
                    repository: undefined,
                    branch: undefined,
                    status: undefined,
                    thread: undefined,
                  })
                }
              >
                <T>Clear</T>
              </Button>
            ) : null}
          </div>
        ) : null}
        {testsView ? null : (
          <>
            {runs.length > 0 && limitedUntil !== null ? (
              <Notice>
                {limitedUntil > now ? (
                  <T>
                    GitHub's hourly limit is used up. These runs may be old; VZN reads again after{" "}
                    <Var>{clockTime(limitedUntil)}</Var>.
                  </T>
                ) : (
                  <T>GitHub's hourly limit is used up. These runs may be old.</T>
                )}
              </Notice>
            ) : isLowQuota(quota, now) && quota !== null ? (
              <Notice>
                {gt(
                  "{count} of GitHub's hourly reads are left, so this page updates once a minute until {time}.",
                  { count: quota.remaining, time: clockTime(quota.resetAt) },
                )}
              </Notice>
            ) : null}
            {capable.length > 0 && outdated.length > 0 ? (
              <Notice>
                <T>
                  Not shown, because its VZN server is too old:{" "}
                  <Var>{outdated.map((environment) => environment.label).join(", ")}</Var>
                </T>
              </Notice>
            ) : null}
            {runs.length > 0 && answerError !== null ? (
              <Notice>
                <T>
                  Some runs could not be read. <Var>{answerError}</Var>
                </T>
              </Notice>
            ) : null}
            {runs.length > 0 && problems.some(({ error }) => error.reason !== "rate-limited") ? (
              <Notice>
                {problems
                  .filter(({ error }) => error.reason !== "rate-limited")
                  .map(({ host, repository, error }) => (
                    <span key={`${host}/${repository}`} className="wrap-anywhere">
                      <strong className="font-medium">{repository}</strong>: {error.detail}
                    </span>
                  ))}
              </Notice>
            ) : null}
          </>
        )}
        {body}
      </div>
    </SidebarInset>
  );
}
