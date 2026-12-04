import { gitHubLinkTarget, type GitHubLinkTarget } from "@t3tools/shared/leadCards";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { readLocalApi } from "../../localApi";
import { toastManager } from "../ui/toast";

/**
 * A release, tag, commit or Actions run on GitHub, by a short name. It opens in the browser through
 * the app's shell, which only passes web links; the card's schema already allows only github.com.
 */
export function GitHubLinkRow(props: { readonly url: string }) {
  const gt = useGT();
  const target = gitHubLinkTarget(props.url);
  if (target === null) return null;
  const label = gitHubLinkName(gt, target);
  return (
    <a
      href={props.url}
      target="_blank"
      rel="noopener noreferrer"
      data-lead-card-link=""
      onClick={(event) => {
        const api = readLocalApi();
        if (api === undefined) return;
        event.preventDefault();
        void api.shell.openExternal(props.url).catch((error: unknown) => {
          toastManager.add({
            type: "error",
            title: gt("Could not open the link"),
            description: error instanceof Error ? error.message : undefined,
          });
        });
      }}
      className="mt-2 flex min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-muted-foreground text-xs hover:text-foreground"
    >
      <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate font-medium">{label}</span>
      {target.kind === "repo" ? null : (
        <span className="min-w-0 truncate font-mono text-muted-foreground/80">{target.repo}</span>
      )}
    </a>
  );
}

function gitHubLinkName(gt: ReturnType<typeof useGT>, target: GitHubLinkTarget): string {
  const { name } = target;
  switch (target.kind) {
    case "release":
      return name === null ? gt("Release") : gt("Release {name}", { name });
    case "releases":
      return gt("Releases");
    case "tree":
      return name === null ? gt("Code") : gt("Code at {name}", { name });
    case "tags":
      return gt("Tags");
    case "commit":
      return name === null ? gt("Commit") : gt("Commit {name}", { name });
    case "commits":
      return name === null ? gt("Commits") : gt("Commits on {name}", { name });
    case "run":
      return name === null
        ? gt("Workflow run")
        : gt("Run {name}", { name, $context: "a GitHub Actions workflow run" });
    case "pull":
      return name === null ? gt("Pull request") : gt("Pull request #{name}", { name });
    case "issue":
      return name === null ? gt("Issue") : gt("Issue #{name}", { name });
    case "compare":
      return name === null ? gt("Compare") : gt("Compare {name}", { name });
    case "repo":
      return target.repo;
  }
}
