import type {
  ProviderApprovalOption,
  ProviderApprovalPushHooks,
  ProviderRequestKind,
} from "@t3tools/contracts";

/**
 * What a person saw when they answered an approval. The client sends it back with the answer, and
 * the server compares it with the request as it stands, so an answer never reaches anything else.
 */
export function approvalRevision(request: {
  readonly requestId: string;
  readonly requestKind: ProviderRequestKind;
  readonly createdAt: string;
  readonly detail?: string | undefined;
  readonly detailIsComplete?: true | undefined;
  readonly reason?: string | undefined;
  readonly appName?: string | undefined;
  readonly pushHooks?: ProviderApprovalPushHooks | undefined;
  readonly options?: ReadonlyArray<ProviderApprovalOption> | undefined;
}): string {
  const { pushHooks } = request;
  return JSON.stringify([
    request.requestId,
    request.requestKind,
    request.createdAt,
    request.detail ?? "",
    request.detailIsComplete ?? false,
    request.reason ?? "",
    request.appName ?? "",
    pushHooks === undefined
      ? null
      : [
          pushHooks.branch,
          pushHooks.files,
          pushHooks.commands.map(({ name, command }) => [name, command]),
        ],
    request.options?.map(({ decision, label, warning }) => [decision, label, warning ?? ""]) ??
      null,
  ]);
}
