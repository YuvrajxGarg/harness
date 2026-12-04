import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { useEnvironmentThread } from "~/state/threads";
import type { FileChangeItem } from "./tests.logic";

/** The thread's file edits with their times, to place them between two test runs. */
export function useThreadFileChanges(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlyArray<FileChangeItem> {
  const projection = Option.getOrNull(useEnvironmentThread(environmentId, threadId).data);
  return (projection?.turnItems ?? []).flatMap((item): ReadonlyArray<FileChangeItem> => {
    if (item.type !== "file_change") return [];
    const at = item.completedAt ?? item.startedAt;
    if (at === null) return [];
    return [
      {
        fileName: item.fileName,
        additions: item.additions,
        deletions: item.deletions,
        at: DateTime.toEpochMillis(at),
      },
    ];
  });
}
