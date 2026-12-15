import type { AgentGuardInputs } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import {
  BatteryMediumIcon,
  LaptopIcon,
  ThermometerIcon,
  WifiIcon,
  WifiOffIcon,
} from "lucide-react";

import { cn } from "../../../lib/utils";
import { healthTiles, type HealthTile } from "./hostModel";

const ICON = {
  battery: BatteryMediumIcon,
  heat: ThermometerIcon,
  lid: LaptopIcon,
  network: WifiIcon,
} as const;

/** Battery, heat, lid and network, as four small readings. */
export function HealthTiles({
  inputs,
  className,
}: {
  readonly inputs: AgentGuardInputs;
  readonly className?: string;
}) {
  return (
    <dl className={cn("grid grid-cols-4 gap-1.5", className)}>
      {healthTiles(inputs).map((tile) => (
        <Tile key={tile.key} tile={tile} offline={inputs.online === "false"} />
      ))}
    </dl>
  );
}

function Tile({ tile, offline }: { readonly tile: HealthTile; readonly offline: boolean }) {
  const m = useMessages();
  const Icon = tile.key === "network" && offline ? WifiOffIcon : ICON[tile.key];
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-xl border border-border/70 px-1.5 py-2",
        tile.tone === "warning" && "text-warning-foreground",
        tile.tone === "bad" && "text-destructive",
      )}
    >
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      <dd className="font-medium text-sm leading-tight wrap-anywhere">{m(tile.value)}</dd>
      <dt className="text-2xs text-muted-foreground leading-tight wrap-anywhere">
        {m(tile.label)}
      </dt>
    </div>
  );
}
