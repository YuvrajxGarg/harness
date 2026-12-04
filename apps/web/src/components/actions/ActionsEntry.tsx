import { T, useGT } from "gt-react";
import { CirclePlayIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";

import { useActionsSupported } from "../../state/environments";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarMenuButton } from "../ui/sidebar";

/** Leads from the pull requests page to Actions. */
export function ActionsPageButton() {
  const supported = useActionsSupported();
  const navigate = useNavigate();
  if (!supported) return null;
  return (
    <Button size="sm" variant="ghost-muted" onClick={() => void navigate({ to: "/actions" })}>
      <CirclePlayIcon aria-hidden />
      <T context="GitHub Actions, the page of workflow runs">Actions</T>
    </Button>
  );
}

/** The sidebar's pull requests button, once there are two pages behind it. */
export function PullRequestsAndActionsMenu({
  onPullRequests,
  onActions,
}: {
  readonly onPullRequests: () => void;
  readonly onActions: () => void;
}) {
  const gt = useGT();
  const label = gt("Pull requests and Actions");
  return (
    <Menu>
      <MenuTrigger render={<SidebarMenuButton size="icon" aria-label={label} title={label} />}>
        <PullRequestGlyph.pullRequest />
      </MenuTrigger>
      <MenuPopup align="start" side="top">
        <MenuItem onClick={onPullRequests}>
          <PullRequestGlyph.pullRequest />
          <T>Pull requests</T>
        </MenuItem>
        <MenuItem onClick={onActions}>
          <CirclePlayIcon aria-hidden />
          <T context="GitHub Actions, the page of workflow runs">Actions</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
