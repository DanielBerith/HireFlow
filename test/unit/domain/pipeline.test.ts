import { describe, expect, it } from "vitest";
import {
  acceptsScorecards,
  ensureCanLeave,
  ensureCanMove,
  isWaiting,
  nextStages,
  requiredStages,
  skippedStages,
  Stages,
  type Stage,
} from "../../../src/domain/applications/pipeline.js";
import { BusinessRuleError, InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { brokenRule } from "../support/test-data.js";

describe("the pipeline", () => {
  it("always requires an offer before a hire", () => {
    expect(requiredStages([])).toEqual(["Offer"]);
    expect(requiredStages(["Interview"])).toEqual(["Interview", "Offer"]);
    expect(requiredStages(["Interview", "Screening"])).toEqual(["Screening", "Interview", "Offer"]);
  });

  it.each<[Stage, Stage, Stage[]]>([
    ["Applied", "Interview", ["Screening"]],
    ["Applied", "Offer", ["Screening", "Interview"]],
    ["Applied", "Hired", ["Screening", "Interview", "Offer"]],
    ["Screening", "Offer", ["Interview"]],
    ["Interview", "Offer", []],
    ["Offer", "Hired", []],
  ])("knows a move from %s to %s skips %j when both stages are required", (from, to, skipped) => {
    expect(skippedStages(from, to, ["Screening", "Interview"])).toEqual(skipped);
  });

  it.each<[Stage, Stage]>([
    ["Applied", "Screening"],
    ["Screening", "Interview"],
    ["Interview", "Offer"],
    ["Offer", "Hired"],
  ])("lets an application move from %s to the next stage %s", (from, to) => {
    expect(() => ensureCanMove(from, to, ["Screening", "Interview"])).not.toThrow();
  });

  it("lets an application skip a stage the opening does not require", () => {
    expect(() => ensureCanMove("Applied", "Interview", ["Interview"])).not.toThrow();
    expect(() => ensureCanMove("Applied", "Offer", [])).not.toThrow();
    expect(() => ensureCanMove("Screening", "Offer", ["Screening"])).not.toThrow();
  });

  it("refuses to skip a required stage, and names it", () => {
    try {
      ensureCanMove("Applied", "Offer", ["Interview"]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BusinessRuleError);
      expect(error).toMatchObject({
        code: "required_stage_skipped",
        message: "Offer cannot follow Applied: the opening requires Interview first.",
        extensions: { skipped: ["Interview"] },
      });
    }
    expect(brokenRule(() => ensureCanMove("Applied", "Hired", []))).toBe("required_stage_skipped");
  });

  it.each<[Stage, Stage]>([
    ["Interview", "Screening"],
    ["Offer", "Applied"],
    ["Screening", "Screening"],
    ["Hired", "Offer"],
    ["Rejected", "Screening"],
    ["Withdrawn", "Interview"],
    ["Applied", "Rejected"],
  ])("refuses a move from %s back or sideways to %s", (from, to) => {
    expect(() => ensureCanMove(from, to, [])).toThrow(InvalidStatusTransitionError);
  });

  it("lets any waiting application be rejected or withdrawn, and nothing after the end", () => {
    for (const stage of ["Applied", "Screening", "Interview", "Offer"] as const) {
      expect(() => ensureCanLeave(stage, "Rejected")).not.toThrow();
      expect(() => ensureCanLeave(stage, "Withdrawn")).not.toThrow();
    }
    for (const stage of ["Hired", "Rejected", "Withdrawn"] as const) {
      expect(() => ensureCanLeave(stage, "Rejected")).toThrow("Application cannot move from");
    }
  });

  it("lists where an application can go next", () => {
    expect(nextStages("Applied", ["Screening", "Interview"])).toEqual(["Screening"]);
    expect(nextStages("Applied", ["Interview"])).toEqual(["Screening", "Interview"]);
    expect(nextStages("Applied", [])).toEqual(["Screening", "Interview", "Offer"]);
    expect(nextStages("Interview", [])).toEqual(["Offer"]);
    expect(nextStages("Offer", [])).toEqual(["Hired"]);
    expect(nextStages("Hired", [])).toEqual([]);
    expect(nextStages("Rejected", [])).toEqual([]);
  });

  it("knows which stages are still waiting and take scorecards", () => {
    expect(Stages.filter(isWaiting)).toEqual(["Applied", "Screening", "Interview", "Offer"]);
    expect(Stages.filter(acceptsScorecards)).toEqual(["Applied", "Screening", "Interview"]);
  });
});
