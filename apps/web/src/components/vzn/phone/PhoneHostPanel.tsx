import { T, useGT } from "gt-react";
import { CheckIcon, LaptopIcon, MoonIcon, PauseIcon, PlayIcon, SunIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { cn } from "../../../lib/utils";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../../ui/sheet";
import { HealthTiles } from "../host/HealthTiles";
import { minutesUntilSeven, parseStayAwakeMinutes } from "../host/hostModel";
import { useAwakeText } from "../host/useAwakeText";
import type { HostControls } from "../host/useHostControls";

/**
 * The computer on the phone: its health, and buttons to pause or resume every agent, keep it
 * awake or put it to sleep. Lid, battery and guard settings stay on the computer.
 */
export function PhoneHostPanel({
  host,
  working,
}: {
  readonly host: HostControls;
  /** How many agents on this computer are working now. */
  readonly working: number;
}) {
  const gt = useGT();
  const awakeText = useAwakeText();
  const [choosing, setChoosing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [asleep, setAsleep] = useState<"asked" | "gone" | null>(null);
  // A computer that stopped answering and came back has woken, so the notice is stale.
  if (asleep === "asked" && !host.connected) setAsleep("gone");
  if (asleep === "gone" && host.connected) setAsleep(null);
  const { status, guards } = host;
  if (status === null) return null;

  const paused = guards?.pausedThreads.length ?? 0;
  const resumeAll = (guards?.pausedAllReasons.length ?? 0) > 0 || (paused > 0 && working === 0);

  return (
    <section aria-label={gt("This computer")} className="px-5 pb-6">
      <div className="rounded-2xl border border-border/70 bg-card">
        <div className="flex items-center gap-3 p-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted/60">
            <LaptopIcon aria-hidden className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-base">{host.label}</span>
            <span className="block text-muted-foreground text-xs" role="status">
              {!host.connected ? (
                <T>Not connected. Your phone can’t wake a sleeping computer.</T>
              ) : asleep === "asked" && !status.sleepFailed ? (
                <T>Going to sleep. Your phone can’t wake it.</T>
              ) : (
                awakeText(status)
              )}
            </span>
          </span>
        </div>
        <HealthTiles
          inputs={status.inputs}
          className={cn("px-3.5 pb-3.5", !host.connected && "opacity-60")}
        />
        <div
          className={cn(
            "grid gap-2 border-border/60 border-t p-2.5",
            status.canSleepNow ? "grid-cols-3" : "grid-cols-2",
          )}
        >
          <PanelButton
            disabled={!host.canAct || (!resumeAll && working === 0)}
            onClick={() => void (resumeAll ? host.resume() : host.pause())}
          >
            {resumeAll ? <PlayIcon /> : <PauseIcon />}
            {resumeAll ? <T>Resume all</T> : <T>Pause all</T>}
          </PanelButton>
          <PanelButton disabled={!host.canAct} onClick={() => setChoosing(true)}>
            <SunIcon />
            <T>Stay awake</T>
          </PanelButton>
          {status.canSleepNow ? (
            <PanelButton disabled={!host.canAct} onClick={() => setConfirming(true)}>
              <MoonIcon />
              <T>Sleep now</T>
            </PanelButton>
          ) : null}
        </div>
      </div>
      {host.error !== null ? (
        <p role="alert" className="mt-2 text-destructive text-sm">
          {host.error}
        </p>
      ) : null}
      {host.mayOperate ? null : (
        <p className="mt-2 text-muted-foreground text-xs">
          <T>This phone is only allowed to look.</T>
        </p>
      )}

      <Sheet open={choosing} onOpenChange={setChoosing}>
        <SheetPopup side="bottom">
          <StayAwakeChoices host={host} onChosen={() => setChoosing(false)} />
        </SheetPopup>
      </Sheet>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Put the computer to sleep?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Agents pause now, so a step in progress is cut short. Press Resume when you are
                back. Your phone can’t wake it.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              disabled={!host.canAct}
              onClick={() => {
                setConfirming(false);
                void host.sleepNow().then((taken) => taken && setAsleep("asked"));
              }}
            >
              <T>Sleep now</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </section>
  );
}

/** Icon over label, so three of them fit a narrow phone in any language. */
function PanelButton(props: {
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex min-h-15 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-background px-1.5 py-2 text-center font-medium text-xs leading-tight active:bg-accent disabled:opacity-60 [&_svg]:size-4.5 [&_svg]:shrink-0"
      {...props}
    />
  );
}

function StayAwakeChoices({
  host,
  onChosen,
}: {
  readonly host: HostControls;
  readonly onChosen: () => void;
}) {
  const gt = useGT();
  const awakeText = useAwakeText();
  const [custom, setCustom] = useState("");
  // Read when the sheet opens, so "Until 07:00" counts from now.
  const [untilSeven] = useState(() => minutesUntilSeven(new Date()));
  const status = host.status;
  if (status === null) return null;
  const refused = !status.keepAwakeEnabled || status.stayAwakeBlockedBy !== null;
  const customMinutes = parseStayAwakeMinutes(custom);

  const choose = (minutes: number | null) => {
    void host.stayAwake(minutes).then((done) => done !== null && onChosen());
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (customMinutes !== null && !refused && host.canAct) choose(customMinutes);
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle>
          <T>Keep the computer awake</T>
        </SheetTitle>
        <SheetDescription>
          {refused ? (
            awakeText(status)
          ) : (
            <T>Closing the lid still sleeps it. Heat and battery rules still win.</T>
          )}
        </SheetDescription>
      </SheetHeader>
      <div className="grid gap-3 overflow-y-auto px-6 pb-6">
        <ul className="overflow-hidden rounded-2xl border border-border/70">
          <Choice disabled={refused || !host.canAct} onClick={() => choose(60)}>
            <T>For 1 hour</T>
          </Choice>
          <Choice disabled={refused || !host.canAct} onClick={() => choose(120)}>
            <T>For 2 hours</T>
          </Choice>
          {untilSeven === null ? null : (
            <Choice disabled={refused || !host.canAct} onClick={() => choose(untilSeven)}>
              <T>Until 07:00</T>
            </Choice>
          )}
          <Choice
            disabled={!host.canAct}
            checked={status.stayAwakeUntil === null}
            onClick={() => choose(null)}
          >
            <T>Only while agents work</T>
          </Choice>
        </ul>
        <form onSubmit={submit} className="flex items-center gap-2">
          <Input
            aria-label={gt("Minutes to stay awake, up to 480")}
            placeholder={gt("Minutes, up to 480")}
            inputMode="numeric"
            value={custom}
            disabled={refused}
            onChange={(event) => setCustom(event.target.value)}
          />
          <Button type="submit" disabled={refused || !host.canAct || customMinutes === null}>
            <T>Stay awake</T>
          </Button>
        </form>
        {host.error !== null ? (
          <p role="alert" className="text-destructive text-sm">
            {host.error}
          </p>
        ) : null}
        {/* Clears the phone's home indicator. */}
        <div aria-hidden className="pb-safe" />
      </div>
    </>
  );
}

function Choice({
  checked = false,
  children,
  ...props
}: {
  readonly checked?: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <li className="border-border/60 border-b last:border-b-0">
      <button
        type="button"
        aria-pressed={checked}
        className="flex min-h-12 w-full items-center gap-3 px-3.5 text-start text-base active:bg-accent disabled:opacity-60"
        {...props}
      >
        <span className="flex-1">{children}</span>
        {checked ? <CheckIcon aria-hidden className="size-4" /> : null}
      </button>
    </li>
  );
}
