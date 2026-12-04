/**
 * After-upload guide, reading progress, and game-plan order
 * (2026-11-22, owner instruction). Synthetic data only.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { getReadProgress, setReadProgress, finishReadProgress, __clearReadProgressForTests } from "@/lib/onboarding/read-progress";
import { AFTER_UPLOAD_STAGES, SECONDARY_FREEZE_STEP, CLASS_EXPLAINED, REMEDY_EXPLAINED } from "@/lib/education/process-guide";
import { GAME_PLAN_STEP_ORDER, buildGamePlan } from "@/lib/game-plan/plan";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";

describe("reading progress", () => {
  beforeEach(() => __clearReadProgressForTests());

  it("adds pages across reports and only reaches 100% when every report is finished", () => {
    setReadProgress("s1", "Equifax:a.pdf", 10, 22);
    setReadProgress("s1", "TransUnion:b.pdf", 5, 22);
    let p = getReadProgress("s1")!;
    expect(p.pagesRead).toBe(15);
    expect(p.pagesTotal).toBe(44);
    expect(p.percent).toBe(34);
    expect(p.filesReading).toBe(2);
    setReadProgress("s1", "Equifax:a.pdf", 22, 22);
    setReadProgress("s1", "TransUnion:b.pdf", 22, 22);
    expect(getReadProgress("s1")!.percent).toBe(99);
    finishReadProgress("s1", "Equifax:a.pdf");
    finishReadProgress("s1", "TransUnion:b.pdf");
    p = getReadProgress("s1")!;
    expect(p.percent).toBe(100);
    expect(p.filesDone).toBe(2);
  });

  it("is null for a session with nothing being read", () => {
    expect(getReadProgress("nobody")).toBeNull();
  });
});

describe("process guide", () => {
  it("walks the customer through every stage in order, ending with the game plan", () => {
    expect(AFTER_UPLOAD_STAGES.map((s) => s.id)).toEqual(["documents", "reading", "linking", "first-look", "audit", "game-plan"]);
    for (const s of AFTER_UPLOAD_STAGES) expect(s.body.length).toBeGreaterThan(80);
    expect(AFTER_UPLOAD_STAGES.find((s) => s.id === "game-plan")!.body).toMatch(/Step 1 is freezing the secondary bureaus/);
  });

  it("explains every finding class and remedy", () => {
    for (const v of Object.values(CLASS_EXPLAINED)) expect(v.length).toBeGreaterThan(30);
    for (const v of Object.values(REMEDY_EXPLAINED)) expect(v.length).toBeGreaterThan(15);
    expect(SECONDARY_FREEZE_STEP.title).toMatch(/^Step 1/);
  });
});

describe("game plan order", () => {
  it("every plan starts with the secondary-bureau freeze, then the original process", () => {
    expect(GAME_PLAN_STEP_ORDER).toEqual(["secondary-freeze", "identity", "round-1", "round-2"]);
    const run = runAudit({ consumerId: "consumer_test_plan", reports: FX_01 });
    const plan = buildGamePlan(run);
    expect(plan.steps[0]).toBe("secondary-freeze");
  });
});
