import type { DesktopMenuBarAction, DesktopTrayThread } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon, MoonIcon, PauseIcon, PlayIcon, PowerIcon, SunIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { AgentFace } from "../AgentFace";
import { ApprovalReview } from "../phone/ApprovalReview";
import { ClosedRequestText } from "../phone/ClosedRequestText";
import { HealthTiles } from "./HealthTiles";
import { minutesUntilSeven, PAUSE_REASON_TEXT } from "./hostModel";
import type { MenuBarApproval, MenuBarRow, MenuBarState } from "./menuBarState";
import { useAwakeText } from "./useAwakeText";

type Act = (action: DesktopMenuBarAction) => void;

/**
 * The Mac menu bar popover. It draws what the main window sends and reports button presses back;
 * it holds no connection of its own.
 */
export function MenuBarPanel({
  state,
  act,
}: {
  readonly state: MenuBarState | null;
  readonly act: Act;
}) {
  if (state === null) {
    return (
      <div className="grid gap-3 p-4">
        <p className="text-sm">
          <T>Open VZN to see your agents.</T>
        </p>
        <Button onClick={() => act({ type: "open" })}>
          <T>Open VZN</T>
        </Button>
      </div>
    );
  }
  return (
    <div className="divide-y divide-border/70 text-sm">
      <Health state={state} />
      {state.approval === null ? null : (
        <NeedsYou
          key={state.approval.key}
          approval={state.approval}
          count={state.needsYou}
          state={state}
          act={act}
        />
      )}
      {state.rows.length === 0 ? null : <Crew state={state} act={act} />}
      {state.host === null ? null : <Controls state={state} act={act} />}
      <div className="p-1.5">
        <MenuRow icon={<ExternalLinkIcon />} onClick={() => act({ type: "open" })}>
          <T>Open VZN</T>
        </MenuRow>
      </div>
    </div>
  );
}

function Health({ state }: { readonly state: MenuBarState }) {
  const awakeText = useAwakeText();
  const { host, needsYou, working } = state;
  // Only a problem takes the place of the line about the lid.
  const problem =
    host !== null &&
    (host.sleepFailed || !host.keepAwakeEnabled || host.stayAwakeBlockedBy !== null);
  return (
    <header className="grid gap-3 p-3.5">
      <div className="flex items-center gap-3">
        {state.lead === null ? null : (
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted/60">
            <AgentFace agent={state.lead} size={30} />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="font-semibold text-base">
            {needsYou > 0 && working > 0 ? (
              <T>
                <Var>{needsYou}</Var> waiting on you · <Var>{working}</Var> working
              </T>
            ) : needsYou > 0 ? (
              <T>
                <Var>{needsYou}</Var> waiting on you
              </T>
            ) : working > 0 ? (
              <T>
                <Var>{working}</Var> working
              </T>
            ) : (
              <T>All quiet</T>
            )}
          </h1>
          <p className="text-muted-foreground text-xs" role="status">
            {!state.connected || host === null ? (
              <T>Not connected.</T>
            ) : problem ? (
              awakeText({
                ...host,
                stayAwakeUntil:
                  host.stayAwakeUntil === null ? null : DateTime.makeUnsafe(host.stayAwakeUntil),
              })
            ) : (
              <T>Closing the lid still sleeps this Mac.</T>
            )}
          </p>
        </div>
      </div>
      {host === null ? null : <HealthTiles inputs={host.inputs} />}
      {state.error === null ? null : (
        <p role="alert" className="text-destructive text-xs">
          {state.error}
        </p>
      )}
    </header>
  );
}

function SectionTitle({ children }: { readonly children: React.ReactNode }) {
  return <h2 className="font-semibold text-muted-foreground text-xs">{children}</h2>;
}

function NeedsYou({
  approval,
  count,
  state,
  act,
}: {
  readonly approval: MenuBarApproval;
  readonly count: number;
  readonly state: MenuBarState;
  readonly act: Act;
}) {
  const gt = useGT();
  const open = () => act({ type: "open", thread: approval.thread });
  return (
    <section aria-label={gt("Needs you")} className="grid gap-2 p-3.5">
      <div className="flex items-center gap-2">
        <SectionTitle>
          <T>Needs you</T>
        </SectionTitle>
        {count > 0 ? (
          <span className="rounded-full bg-warning/15 px-1.5 text-2xs text-warning tabular-nums">
            {count}
          </span>
        ) : null}
      </div>
      <div
        className={cn(
          "min-w-0 rounded-xl border p-3",
          approval.outcome === null ? "border-warning/30 bg-warning/6" : "border-border/70",
        )}
      >
        <button
          type="button"
          onClick={open}
          className="flex w-full items-center gap-2.5 text-start"
        >
          {approval.agent === null ? null : <AgentFace agent={approval.agent} size={26} />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{approval.task}</span>
            <span className="block truncate text-muted-foreground text-xs">{approval.project}</span>
          </span>
        </button>
        {approval.outcome !== null ? (
          <div className="mt-3 grid gap-2" role="status">
            <p>
              <ClosedRequestText outcome={approval.outcome} />
            </p>
            <Button
              variant="outline"
              disabled={approval.confirming}
              onClick={() => act({ type: "next-approval" })}
            >
              {approval.hasNext
                ? gt("Show the next request")
                : gt("OK", { $context: "button that closes a notice" })}
            </Button>
          </div>
        ) : approval.request !== null ? (
          <ApprovalReview
            approval={approval.request}
            agentName={approval.agentName ?? undefined}
            folder={approval.folder ?? undefined}
            connected={state.connected}
            mayAnswer={state.mayOperate}
            sending={approval.sending}
            error={approval.error}
            openLabel={<T>Open VZN</T>}
            onOpen={open}
            onDecide={(decision) => act({ type: "answer", key: approval.key, decision })}
          />
        ) : (
          <div className="mt-3 grid gap-2">
            {approval.question ? (
              <p>
                <T>Has a question for you</T>
              </p>
            ) : null}
            <Button variant="outline" onClick={open}>
              <T>Open VZN</T>
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function Crew({ state, act }: { readonly state: MenuBarState; readonly act: Act }) {
  const gt = useGT();
  return (
    <section aria-label={gt("Agents")} className="p-3.5 pb-2">
      <SectionTitle>
        <T>Agents</T>
      </SectionTitle>
      <ul className="mt-1.5">
        {state.rows.map((row) => (
          <AgentRow key={row.thread.threadId} row={row} canAct={state.canAct} act={act} />
        ))}
      </ul>
    </section>
  );
}

function AgentRow({
  row,
  canAct,
  act,
}: {
  readonly row: MenuBarRow;
  readonly canAct: boolean;
  readonly act: Act;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread: DesktopTrayThread = row.thread;
  const paused = row.state === "paused";
  return (
    <li className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => act({ type: "open", thread })}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1.5 text-start hover:bg-accent"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted/60">
          {row.agent === null ? (
            <span className="text-muted-foreground text-xs">
              {row.task.slice(0, 1).toUpperCase()}
            </span>
          ) : (
            <AgentFace agent={row.agent} size={22} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{row.name ?? row.task}</span>
          <span
            className={cn(
              "block truncate text-xs",
              row.state === "needs-you" ? "text-warning" : "text-muted-foreground",
            )}
          >
            {row.state === "needs-you" ? (
              <T>Needs you</T>
            ) : row.state === "working" ? (
              <T>Working</T>
            ) : (
              m(PAUSE_REASON_TEXT[row.pauseReason ?? "manual"])
            )}
            {row.name === null ? null : ` · ${row.task}`}
          </span>
        </span>
      </button>
      {row.state === "needs-you" ? null : (
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={!canAct}
          aria-label={
            paused
              ? gt("Resume {task}", { task: row.task })
              : gt("Pause {task}", { task: row.task })
          }
          onClick={() => act({ type: paused ? "resume" : "pause", threadId: thread.threadId })}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
        </Button>
      )}
    </li>
  );
}

function MenuRow({
  icon,
  children,
  ...props
}: {
  readonly icon: React.ReactNode;
  readonly children: React.ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2 text-start hover:bg-accent disabled:opacity-60 disabled:hover:bg-transparent [&_svg]:size-4 [&_svg]:shrink-0"
      {...props}
    >
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  );
}

function Controls({ state, act }: { readonly state: MenuBarState; readonly act: Act }) {
  const gt = useGT();
  const [confirming, setConfirming] = useState(false);
  // Read once, when the popover draws the controls.
  const [untilSeven] = useState(() => minutesUntilSeven(new Date()));
  const host = state.host!;
  const awakeRefused = !host.keepAwakeEnabled || host.stayAwakeBlockedBy !== null;
  const until = host.stayAwakeUntil;
  const anyone = state.resumeAll || state.working > 0;

  return (
    <section aria-label={gt("This Mac")} className="p-1.5">
      <label className="flex min-h-8 items-center gap-2.5 px-2">
        <SunIcon aria-hidden className="size-4 shrink-0" />
        <span className="flex-1">
          <T>Stay awake</T>
        </span>
        <select
          className="max-w-40 rounded-md border border-border bg-background px-1.5 py-0.5 text-xs disabled:opacity-60"
          value={until === null ? "working" : "until"}
          disabled={!state.canAct || (awakeRefused && until === null)}
          onChange={(event) => {
            const choice = event.target.value;
            if (choice === "until") return;
            act({ type: "stay-awake", minutes: choice === "working" ? null : Number(choice) });
          }}
        >
          <option value="working">{gt("While agents work")}</option>
          {until === null ? null : (
            <option value="until">
              {gt("Until {time}", {
                time: new Date(until).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              })}
            </option>
          )}
          <option value="60" disabled={awakeRefused}>
            {gt("For 1 hour")}
          </option>
          <option value="120" disabled={awakeRefused}>
            {gt("For 2 hours")}
          </option>
          {untilSeven === null ? null : (
            <option value={untilSeven} disabled={awakeRefused}>
              {gt("Until 07:00")}
            </option>
          )}
        </select>
      </label>
      <MenuRow
        icon={state.resumeAll ? <PlayIcon /> : <PauseIcon />}
        disabled={!state.canAct || !anyone}
        onClick={() => act({ type: state.resumeAll ? "resume" : "pause" })}
      >
        {state.resumeAll ? <T>Resume all</T> : <T>Pause all</T>}
      </MenuRow>
      {!host.canSleepNow ? null : confirming ? (
        <div role="group" aria-label={gt("Sleep now")} className="grid gap-2 px-2 py-1.5">
          <p className="text-xs">
            <T>
              Agents pause now, so a step in progress is cut short. Press Resume when you are back.
            </T>
          </p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              size="sm"
              disabled={!state.canAct}
              onClick={() => {
                setConfirming(false);
                act({ type: "sleep-now" });
              }}
            >
              <T>Sleep now</T>
            </Button>
          </div>
        </div>
      ) : (
        <MenuRow icon={<MoonIcon />} disabled={!state.canAct} onClick={() => setConfirming(true)}>
          <T>Sleep now…</T>
        </MenuRow>
      )}
      <label className="flex min-h-8 items-center gap-2.5 px-2">
        <PowerIcon aria-hidden className="size-4 shrink-0" />
        <span className="flex-1">
          <T>Keep this Mac awake</T>
        </span>
        <Switch
          checked={host.keepAwakeEnabled}
          disabled={!state.canAct}
          onCheckedChange={(enabled) => act({ type: "keep-awake", enabled })}
        />
      </label>
    </section>
  );
}
