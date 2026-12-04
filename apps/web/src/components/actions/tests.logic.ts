import type {
  ActionsJobTests,
  ActionsTestFile,
  ActionsTestRun,
  ActionsTestThread,
} from "@t3tools/contracts";

/** A dot: `p` passed, `f` failed, `s` skipped, `r` passed after failing, `n` running, `w` waiting. */
export type TestDot = "p" | "f" | "s" | "r" | "n" | "w";

/** Past this many dots in a row, one dot stands for several tests. */
const MAX_DOTS_PER_ROW = 240;
/** Rows shown before the rest are folded away. */
export const FIRST_ROWS = 40;

// A failure is never hidden by its neighbours: it wins any dot it shares.
const WEIGHT: Record<TestDot, number> = { f: 5, r: 4, n: 3, w: 2, p: 1, s: 0 };

/**
 * The dots of one row. Finished tests come first, in the order they finished; then the one
 * running, then those waiting. A row with more tests than `max` folds several into each dot.
 */
export function dotsOf(
  file: Pick<ActionsTestFile, "results" | "total">,
  running: boolean,
  max = MAX_DOTS_PER_ROW,
): { readonly dots: ReadonlyArray<TestDot>; readonly perDot: number } {
  const finished = [...file.results] as Array<TestDot>;
  const waiting = Math.max(0, (file.total ?? finished.length) - finished.length);
  const all: Array<TestDot> = finished;
  for (let index = 0; index < waiting; index++) {
    all.push(running && index === 0 ? "n" : "w");
  }
  if (all.length <= max) return { dots: all, perDot: 1 };
  const perDot = Math.ceil(all.length / max);
  const dots: Array<TestDot> = [];
  for (let start = 0; start < all.length; start += perDot) {
    let worst: TestDot = all[start]!;
    for (const dot of all.slice(start, start + perDot)) {
      if (WEIGHT[dot] > WEIGHT[worst]) worst = dot;
    }
    dots.push(worst);
  }
  return { dots, perDot };
}

export const failedIn = (file: Pick<ActionsTestFile, "results">) =>
  [...file.results].filter((mark) => mark === "f").length;

export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1) || name;

/** `apps/web`, `packages/shared`, or a top folder: the groups of the folder view. */
export function folderOf(name: string): string {
  const parts = name.split("/");
  if (parts.length === 1) return ".";
  if ((parts[0] === "apps" || parts[0] === "packages") && parts.length > 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0]!;
}

export interface TestFolder {
  readonly name: string;
  readonly files: number;
  readonly total: number | null;
  readonly results: string;
  readonly failed: number;
  readonly durationMs: number;
}

/** Files grouped by folder, failures first, then in the order they were seen. */
export function groupByFolder(files: ReadonlyArray<ActionsTestFile>): ReadonlyArray<TestFolder> {
  const folders = new Map<string, { -readonly [K in keyof TestFolder]: TestFolder[K] }>();
  for (const file of files) {
    const name = folderOf(file.name);
    const folder = folders.get(name) ?? {
      name,
      files: 0,
      total: 0,
      results: "",
      failed: 0,
      durationMs: 0,
    };
    folder.files++;
    folder.total = folder.total === null || file.total === null ? null : folder.total + file.total;
    // Folded later; a long string is cheap, a long array of dots is not.
    if (folder.results.length < MAX_DOTS_PER_ROW * 50) folder.results += file.results;
    folder.failed += failedIn(file);
    folder.durationMs += file.durationMs;
    folders.set(name, folder);
  }
  return [...folders.values()].toSorted(
    (left, right) => (right.failed > 0 ? 1 : 0) - (left.failed > 0 ? 1 : 0),
  );
}

export interface TestEdits {
  readonly files: ReadonlyArray<{
    readonly name: string;
    readonly additions: number;
    readonly deletions: number;
  }>;
  readonly additions: number;
  readonly deletions: number;
}

export interface FileChangeItem {
  readonly fileName: string;
  readonly additions?: number | undefined;
  readonly deletions?: number | undefined;
  /** When the edit was made, in milliseconds. */
  readonly at: number;
}

/** The agent's edits from `from` up to `to` (or now), summed per file. */
export function editsBetween(
  items: ReadonlyArray<FileChangeItem>,
  from: number,
  to: number | null,
): TestEdits | null {
  const byFile = new Map<string, { name: string; additions: number; deletions: number }>();
  for (const item of items) {
    if (item.at <= from || (to !== null && item.at >= to)) continue;
    const entry = byFile.get(item.fileName) ?? { name: item.fileName, additions: 0, deletions: 0 };
    entry.additions += item.additions ?? 0;
    entry.deletions += item.deletions ?? 0;
    byFile.set(item.fileName, entry);
  }
  if (byFile.size === 0) return null;
  const files = [...byFile.values()];
  return {
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

/**
 * What a thread's tests say now. A failure stays a failure while the agent edits: the card says
 * it is being worked on, never that it is fixed, until a run after the edits passes.
 */
export type TestsHeadline =
  | { readonly kind: "running"; readonly failed: number }
  | { readonly kind: "working"; readonly failed: number; readonly edits: TestEdits }
  | { readonly kind: "failed"; readonly failed: number }
  | { readonly kind: "passed"; readonly afterRerun: boolean; readonly edits: TestEdits | null }
  | { readonly kind: "interrupted" };

export function testsHeadline(
  runs: ReadonlyArray<ActionsTestRun>,
  items: ReadonlyArray<FileChangeItem>,
): TestsHeadline | null {
  const latest = runs.at(-1);
  if (latest === undefined) return null;
  const previous = runs.length > 1 ? runs.at(-2)! : null;
  switch (latest.status) {
    case "running":
      return { kind: "running", failed: latest.failed };
    case "interrupted":
      return { kind: "interrupted" };
    case "failed": {
      const edits = editsBetween(items, latest.endedAt ?? latest.startedAt, null);
      return edits === null
        ? { kind: "failed", failed: latest.failed }
        : { kind: "working", failed: latest.failed, edits };
    }
    case "passed": {
      const afterRerun = previous !== null && previous.status === "failed";
      return {
        kind: "passed",
        afterRerun,
        edits: afterRerun
          ? editsBetween(items, previous.endedAt ?? previous.startedAt, latest.startedAt)
          : null,
      };
    }
  }
}

/** The file to name when a run failed: the one with the most failures. */
export function worstFile(run: ActionsTestRun): string | null {
  let worst: ActionsTestFile | null = null;
  for (const file of run.files) {
    if (failedIn(file) > (worst === null ? 0 : failedIn(worst))) worst = file;
  }
  return worst === null ? null : shortName(worst.name);
}

/** How often to ask again: often while a run moves, rarely to notice a new one. Null stops. */
export function testsPollDelay(
  threads: ReadonlyArray<Pick<ActionsTestThread, "runs">>,
  visible: boolean,
): number | null {
  if (!visible) return null;
  return threads.some((thread) => thread.runs?.at(-1)?.status === "running") ? 1_000 : 15_000;
}

/** A chat card shows while a run moves, and for a while after it ends. */
const CARD_AFTER_END_MS = 10 * 60_000;

export function cardRun(runs: ReadonlyArray<ActionsTestRun>, now: number): ActionsTestRun | null {
  const latest = runs.at(-1);
  if (latest === undefined) return null;
  if (latest.status === "running") return latest;
  return latest.endedAt !== null && now - latest.endedAt < CARD_AFTER_END_MS ? latest : null;
}

/** One strip of all of a run's tests, for the chat card. */
export function runStrip(run: ActionsTestRun, max: number) {
  return dotsOf(
    {
      results: run.files.map((file) => file.results).join(""),
      total: run.total === null ? null : Math.max(run.total, run.passed + run.failed + run.skipped),
    },
    run.status === "running",
    max,
  );
}

/** Test counts of a CI run's jobs, added up. */
export function ciTotals(read: ReadonlyArray<ActionsJobTests | null>) {
  let files = 0;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let counted = 0;
  for (const tests of read) {
    if (tests === null) continue;
    counted++;
    files += tests.files.length;
    if (tests.summary !== null) {
      passed += tests.summary.passed;
      failed += tests.summary.failed;
      skipped += tests.summary.skipped;
    } else {
      for (const file of tests.files) {
        failed += file.failed;
        skipped += file.skipped;
        passed += file.tests - file.failed - file.skipped;
      }
    }
  }
  return counted === 0 ? null : { files, passed, failed, skipped };
}

/** Jobs whose logs may hold test counts: finished ones whose name says they test. */
export const isTestJob = (job: { readonly name: string; readonly status: string }) =>
  /\btests?\b/i.test(job.name) && (job.status === "passed" || job.status === "failed");
