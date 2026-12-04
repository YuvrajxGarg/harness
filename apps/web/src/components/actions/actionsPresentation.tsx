import type { ActionsStatus } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleIcon,
  CircleMinusIcon,
  CircleStopIcon,
  CircleXIcon,
  LoaderCircleIcon,
} from "lucide-react";

import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { cn } from "~/lib/utils";

const STATUS = {
  waiting: {
    label: msg("Waiting", { $context: "workflow run status" }),
    Icon: CircleDashedIcon,
    tone: "text-muted-foreground",
    bar: "bg-muted-foreground/40",
  },
  running: {
    label: msg("Running", { $context: "workflow run status" }),
    Icon: LoaderCircleIcon,
    tone: "text-info",
    bar: "bg-info",
  },
  passed: {
    label: msg("Passed", { $context: "workflow run status" }),
    Icon: CircleCheckIcon,
    tone: "text-success",
    bar: "bg-success",
  },
  failed: {
    label: msg("Failed", { $context: "workflow run status" }),
    Icon: CircleXIcon,
    tone: "text-destructive",
    bar: "bg-destructive",
  },
  cancelled: {
    label: msg("Cancelled", { $context: "workflow run status" }),
    Icon: CircleStopIcon,
    tone: "text-muted-foreground",
    bar: "bg-muted-foreground/60",
  },
  skipped: {
    label: msg("Skipped", { $context: "workflow run status" }),
    Icon: CircleMinusIcon,
    tone: "text-muted-foreground",
    bar: "bg-muted-foreground/30",
  },
  neutral: {
    label: msg("Finished", { $context: "workflow run status" }),
    Icon: CircleIcon,
    tone: "text-muted-foreground",
    bar: "bg-muted-foreground/60",
  },
} as const;

export const statusBarClass = (status: ActionsStatus) => STATUS[status].bar;
export const statusLabel = (status: ActionsStatus) => STATUS[status].label;

export function ActionsStatusIcon({
  status,
  hidden = false,
  className,
}: {
  readonly status: ActionsStatus;
  /** The word is already beside it. */
  readonly hidden?: boolean;
  readonly className?: string;
}) {
  const resolve = useMessages();
  const { Icon, label, tone } = STATUS[status];
  return (
    <Icon
      {...(hidden ? { "aria-hidden": true } : { role: "img", "aria-label": resolve(label) })}
      ref={status === "running" ? observeVisibleAnimation : undefined}
      className={cn(
        "size-4 shrink-0",
        tone,
        status === "running" && "motion-safe:visible-animate-spin",
        className,
      )}
    />
  );
}
