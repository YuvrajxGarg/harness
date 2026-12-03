import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ActionsJob,
  type ActionsRepository,
  type ActionsRun,
  type ActionsThread,
} from "@t3tools/contracts";

import type { ActionsAnswer } from "~/state/actions";

export const NOW = Date.parse("2026-12-04T10:00:00Z");
export const at = (secondsFromNow: number) => new Date(NOW + secondsFromNow * 1_000).toISOString();

export const thread = (over: Partial<ActionsThread> = {}): ActionsThread => ({
  threadId: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  title: "Fix the login page",
  match: { kind: "pull-request", number: 42 },
  ...over,
});

export const run = (over: Partial<ActionsRun> = {}): ActionsRun => ({
  id: 1,
  attempt: 1,
  number: 10,
  projectId: ProjectId.make("project-1"),
  host: "github.com",
  repository: "owner/app",
  workflowId: 7,
  workflow: "CI",
  title: "Fix login",
  event: "push",
  branch: "main",
  headSha: "0123456789abcdef",
  status: "passed",
  url: "https://github.com/owner/app/actions/runs/1",
  createdAt: at(-600),
  startedAt: at(-600),
  completedAt: at(-300),
  threads: [],
  ...over,
});

export const job = (over: Partial<ActionsJob> = {}): ActionsJob => ({
  id: 100,
  name: "Build",
  status: "passed",
  url: "https://github.com/owner/app/actions/runs/1/job/100",
  createdAt: at(-600),
  startedAt: at(-600),
  completedAt: at(-300),
  steps: [],
  ...over,
});

export const repository = (over: Partial<ActionsRepository> = {}): ActionsRepository => ({
  projectId: ProjectId.make("project-1"),
  host: "github.com",
  repository: "owner/app",
  readAt: NOW,
  error: null,
  ...over,
});

export const answer = (
  runs: ReadonlyArray<ActionsRun>,
  over: Partial<ActionsAnswer> = {},
): ActionsAnswer => ({
  environmentId: EnvironmentId.make("env-1"),
  data: { runs, repositories: [repository()], quota: null },
  updatedAt: NOW,
  error: null,
  isPending: false,
  ...over,
});
