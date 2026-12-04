import type { ActionsJob, ActionsRunControl } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { RotateCcwIcon, SquareIcon, TriangleAlertIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useServerConfigs } from "~/state/entities";
import {
  actionsControlCommand,
  refreshActionsJobs,
  refreshActionsLists,
  useActionsAccess,
} from "~/state/actions";
import { useAtomCommand } from "~/state/use-atom-command";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { runTarget, type PageRun } from "./actions.logic";
import { controlPlan, runControls, someNames, type ControlPlan } from "./runControl.logic";

const BUTTON_LABEL = {
  cancel: msg("Cancel run", { $context: "stops a GitHub Actions run" }),
  "rerun-failed": msg("Rerun failed jobs"),
  rerun: msg("Rerun all jobs"),
} as const satisfies Record<ActionsRunControl, unknown>;

const DONE_LABEL = {
  cancel: msg("GitHub is cancelling the run. It shows as Cancelled in a few seconds."),
  "rerun-failed": msg("GitHub is starting the failed jobs again."),
  rerun: msg("GitHub is starting every job again."),
} as const satisfies Record<ActionsRunControl, unknown>;

function PlanText({ run, plan }: { readonly run: PageRun; readonly plan: ControlPlan }) {
  const gt = useGT();
  const where = run.branch === null ? run.workflow : `${run.workflow} · ${run.branch}`;
  const named =
    plan.jobs === null || plan.jobs.length === 0
      ? null
      : (() => {
          const { names, more } = someNames(plan.jobs);
          return more === 0
            ? names.join(", ")
            : gt("{names} and {count} more", { names: names.join(", "), count: more });
        })();
  switch (plan.control) {
    case "cancel":
      return (
        <>
          <p>
            {plan.jobs === null ? (
              <T>
                Every running and waiting job of <Var>{where}</Var> stops.
              </T>
            ) : (
              gt(
                "{running} running and {waiting} waiting jobs of {where} stop. Jobs that ended keep their results.",
                { running: plan.running, waiting: plan.waiting, where },
              )
            )}
          </p>
          <p>
            <T>The run stays Cancelled; its stopped jobs are not counted as failed.</T>
          </p>
        </>
      );
    case "rerun-failed":
      return (
        <>
          <p>
            {plan.jobs === null ? (
              <T>
                The failed and cancelled jobs of <Var>{where}</Var> run again as attempt{" "}
                <Var>{plan.nextAttempt}</Var>.
              </T>
            ) : (
              gt(
                "{count, plural, one {{count} failed or cancelled job of {where} runs again as attempt {attempt}: {names}.} other {{count} failed or cancelled jobs of {where} run again as attempt {attempt}: {names}.}}",
                { count: plan.jobs.length, where, attempt: plan.nextAttempt, names: named ?? "" },
              )
            )}
          </p>
          <p>
            <T>GitHub also reruns the jobs that need them. Jobs that passed keep their results.</T>
          </p>
        </>
      );
    case "rerun":
      return (
        <>
          <p>
            {plan.jobs === null ? (
              <T>
                Every job of <Var>{where}</Var> runs again as attempt <Var>{plan.nextAttempt}</Var>.
              </T>
            ) : (
              gt(
                "{count, plural, one {{count} job of {where} runs again as attempt {attempt}.} other {All {count} jobs of {where} run again as attempt {attempt}.}}",
                { count: plan.jobs.length, where, attempt: plan.nextAttempt },
              )
            )}
          </p>
          <p>
            <T>
              The results of attempt <Var>{run.attempt}</Var> stay on GitHub.
            </T>
          </p>
        </>
      );
  }
}

function ReleaseText({ plan }: { readonly plan: ControlPlan }) {
  if (plan.strongWarning) return null;
  return (
    <p data-release-role={plan.release} className="font-medium text-foreground">
      {plan.release === "builds" ? (
        <T>
          A release waits on this run: it builds the release apps. Cancelling stops those builds,
          and nothing is uploaded.
        </T>
      ) : plan.release === "checks" ? (
        <T>A release made from this commit waits on this run’s checks.</T>
      ) : (
        <T>No release waits on this run.</T>
      )}
    </p>
  );
}

function ConfirmControl({
  run,
  plan,
  busy,
  onConfirm,
}: {
  readonly run: PageRun;
  readonly plan: ControlPlan;
  readonly busy: boolean;
  readonly onConfirm: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const keepRef = useRef<HTMLButtonElement>(null);
  const understoodId = useId();
  const [understood, setUnderstood] = useState(false);
  const title =
    plan.control === "cancel"
      ? gt("Cancel this run?")
      : plan.control === "rerun-failed"
        ? gt("Rerun the failed jobs?")
        : gt("Rerun every job?");
  return (
    <AlertDialogPopup
      className="sm:max-w-lg"
      initialFocus={keepRef}
      finalFocus={(closeType) => closeType === "keyboard"}
      data-testid="actions-control-confirm"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
          <p className="wrap-anywhere">{run.title}</p>
          <PlanText run={run} plan={plan} />
          <ReleaseText plan={plan} />
        </AlertDialogDescription>
      </AlertDialogHeader>
      {plan.strongWarning ? (
        <div className="flex flex-col gap-3 px-6 pb-4">
          <Alert variant="error" data-testid="actions-release-warning">
            <TriangleAlertIcon aria-hidden />
            <AlertTitle>
              <T>This run builds a release</T>
            </AlertTitle>
            <AlertDescription>
              <T>
                Running it again can build the apps again and upload new files to the release, over
                the ones there. A published release can change under the people who download it.
                Rerun it only if that is what you want.
              </T>
            </AlertDescription>
          </Alert>
          <label htmlFor={understoodId} className="flex items-start gap-2 text-sm">
            <Checkbox
              id={understoodId}
              checked={understood}
              onCheckedChange={(checked) => setUnderstood(checked === true)}
            />
            <span>
              <T>I understand the release files can be built and uploaded again.</T>
            </span>
          </label>
        </div>
      ) : null}
      <AlertDialogFooter>
        <AlertDialogClose ref={keepRef} render={<Button variant="outline" disabled={busy} />}>
          <T>Keep it as it is</T>
        </AlertDialogClose>
        <Button
          variant={plan.control === "cancel" || plan.strongWarning ? "destructive" : "default"}
          disabled={busy || (plan.strongWarning && !understood)}
          onClick={onConfirm}
        >
          {resolve(BUTTON_LABEL[plan.control])}
        </Button>
      </AlertDialogFooter>
    </AlertDialogPopup>
  );
}

/**
 * Rerun and cancel. Shown only to an account that may write to the repository's Actions, and
 * every one asks first, saying what stops or runs again and whether a release waits on it.
 */
export function ActionsRunControls({
  run,
  jobs,
}: {
  readonly run: PageRun;
  /** The jobs as GitHub names them, not as shown. */
  readonly jobs: ReadonlyArray<ActionsJob> | null;
}) {
  const resolve = useMessages();
  const capable =
    useServerConfigs().get(run.environmentId)?.environment.capabilities.actionsControl === true;
  const access = useActionsAccess(
    capable
      ? { environmentId: run.environmentId, input: { host: run.host, repository: run.repository } }
      : null,
  );
  const send = useAtomCommand(actionsControlCommand, { reportFailure: false });
  const [asked, setAsked] = useState<ActionsRunControl | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<
    | { readonly kind: "done"; readonly control: ActionsRunControl }
    | { readonly kind: "failed"; readonly detail: string }
    | null
  >(null);

  if (access.data?.canControlRuns !== true) return null;
  const controls = runControls(run, jobs);
  const plan = asked === null ? null : controlPlan(run, jobs, asked);

  const confirm = async () => {
    if (asked === null || busy) return;
    setBusy(true);
    const target = runTarget(run);
    const result = await send({ ...target, input: { ...target.input, control: asked } });
    setBusy(false);
    setAsked(null);
    if (result._tag === "Success") {
      setOutcome({ kind: "done", control: asked });
      refreshActionsLists([run.environmentId], { force: true });
      refreshActionsJobs(target);
      return;
    }
    setOutcome({
      kind: "failed",
      detail: readableFailure(
        squashAtomCommandFailure(result),
        resolve(msg("GitHub refused it. Check that you may write to this repository's Actions.")),
      ),
    });
  };

  return (
    <div className="flex flex-col gap-2" data-testid="actions-run-controls">
      <div className="flex flex-wrap gap-2">
        {controls.map((control) => (
          <Button
            key={control}
            size="sm"
            variant={control === "cancel" ? "destructive-outline" : "outline"}
            disabled={busy}
            onClick={() => {
              setOutcome(null);
              setAsked(control);
            }}
          >
            {control === "cancel" ? <SquareIcon aria-hidden /> : <RotateCcwIcon aria-hidden />}
            {resolve(BUTTON_LABEL[control])}
          </Button>
        ))}
      </div>
      {outcome === null ? null : (
        <p role="status" className="text-xs text-muted-foreground">
          {outcome.kind === "done" ? resolve(DONE_LABEL[outcome.control]) : outcome.detail}
        </p>
      )}
      <AlertDialog
        open={plan !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setAsked(null);
        }}
      >
        {plan === null ? null : (
          <ConfirmControl
            key={plan.control}
            run={run}
            plan={plan}
            busy={busy}
            onConfirm={() => void confirm()}
          />
        )}
      </AlertDialog>
    </div>
  );
}
