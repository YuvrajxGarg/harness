import { describe, expect, it } from "vite-plus/test";

import { job, run } from "./actionsTestFixtures";
import { controlPlan, jobsAsShown, releaseRole, runControls, someNames } from "./runControl.logic";

describe("which controls fit a run", () => {
  it("offers only Cancel while a run goes", () => {
    expect(runControls(run({ status: "running" }), null)).toEqual(["cancel"]);
    expect(runControls(run({ status: "waiting" }), [])).toEqual(["cancel"]);
  });

  it("offers the failed jobs only where some failed or were cancelled", () => {
    expect(runControls(run({ status: "passed" }), [job()])).toEqual(["rerun"]);
    expect(runControls(run({ status: "failed" }), [job({ status: "failed" })])).toEqual([
      "rerun-failed",
      "rerun",
    ]);
    expect(runControls(run({ status: "cancelled" }), [job({ status: "cancelled" })])).toEqual([
      "rerun-failed",
      "rerun",
    ]);
    expect(runControls(run({ status: "failed" }), [job()])).toEqual(["rerun"]);
    // Unread jobs: the run's own state decides.
    expect(runControls(run({ status: "failed" }), null)).toEqual(["rerun-failed", "rerun"]);
  });
});

describe("what a release has to do with a run", () => {
  it.each([
    [{ event: "workflow_dispatch", branch: "main" }, "builds"],
    [{ event: "release", branch: null }, "builds"],
    [{ event: "push", branch: "v1.2.0" }, "builds"],
    [{ event: "push", branch: "main" }, "checks"],
    [{ event: "push", branch: "master" }, "checks"],
    [{ event: "push", branch: "dev" }, "none"],
    [{ event: "pull_request", branch: "main" }, "none"],
  ] as const)("%o is %s", (over, role) => {
    expect(releaseRole(over)).toBe(role);
  });
});

describe("a control's plan", () => {
  const jobs = [
    job({ id: 1, status: "running" }),
    job({ id: 2, status: "waiting" }),
    job({ id: 3, status: "passed" }),
    job({ id: 4, status: "skipped" }),
  ];

  it("counts what a cancel stops and what keeps its result", () => {
    expect(controlPlan(run({ status: "running" }), jobs, "cancel")).toMatchObject({
      running: 1,
      waiting: 1,
      kept: 2,
      strongWarning: false,
    });
  });

  it("warns strongly only on rerunning a release run", () => {
    const release = run({ event: "workflow_dispatch", status: "failed", attempt: 2 });
    expect(controlPlan(release, jobs, "rerun")).toMatchObject({
      strongWarning: true,
      nextAttempt: 3,
    });
    expect(controlPlan(release, jobs, "rerun-failed").strongWarning).toBe(true);
    expect(controlPlan(release, jobs, "cancel").strongWarning).toBe(false);
    expect(controlPlan(run({ status: "failed" }), jobs, "rerun").strongWarning).toBe(false);
  });

  it("reruns the failed and cancelled jobs, or every job that ran", () => {
    const ended = [
      job({ id: 1, status: "failed" }),
      job({ id: 2, status: "cancelled" }),
      job({ id: 3, status: "passed" }),
      job({ id: 4, status: "skipped" }),
    ];
    const plan = (control: "rerun" | "rerun-failed") =>
      controlPlan(run({ status: "failed" }), ended, control).jobs?.map(({ id }) => id);
    expect(plan("rerun-failed")).toEqual([1, 2]);
    expect(plan("rerun")).toEqual([1, 2, 3]);
    expect(controlPlan(run({ status: "failed" }), null, "rerun").jobs).toBeNull();
  });
});

describe("a cancelled run's jobs", () => {
  it("shows none as failed, and leaves other runs as GitHub says", () => {
    const jobs = [
      job({
        id: 1,
        status: "failed",
        steps: [{ number: 1, name: "Wait", status: "failed", startedAt: null, completedAt: null }],
      }),
      job({ id: 2, status: "passed" }),
    ];
    const shown = jobsAsShown(run({ status: "cancelled" }), jobs);
    expect(shown.map(({ status }) => status)).toEqual(["cancelled", "passed"]);
    expect(shown[0]!.steps[0]!.status).toBe("cancelled");
    expect(jobsAsShown(run({ status: "failed" }), jobs)).toBe(jobs);
  });
});

it("names a few jobs and counts the rest", () => {
  const jobs = [1, 2, 3, 4, 5].map((id) => job({ id, name: `Job ${id}` }));
  expect(someNames(jobs)).toEqual({ names: ["Job 1", "Job 2", "Job 3"], more: 2 });
});
