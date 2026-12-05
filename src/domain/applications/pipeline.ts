import { BusinessRuleError, InvalidStatusTransitionError } from "../common/errors.js";
import { Formats } from "../common/formats.js";

export const Stages = ["Applied", "Screening", "Interview", "Offer", "Hired", "Rejected", "Withdrawn"] as const;
export type Stage = (typeof Stages)[number];

/** The stages an application passes in this order. Rejected and Withdrawn can follow any stage before Hired. */
const forward: readonly Stage[] = ["Applied", "Screening", "Interview", "Offer", "Hired"];

/** The stages an opening can require. An offer always comes before a hire. */
export const OptionalStages = ["Screening", "Interview"] as const;
export type OptionalStage = (typeof OptionalStages)[number];

/** Where a move can take an application; leaving the pipeline is a rejection or a withdrawal. */
export const MoveTargets = ["Screening", "Interview", "Offer", "Hired"] as const;
export type MoveTarget = (typeof MoveTargets)[number];

/** The stages an application waits in. The others end it. */
export const WaitingStages = ["Applied", "Screening", "Interview", "Offer"] as const;
export type WaitingStage = (typeof WaitingStages)[number];

export function isWaiting(stage: Stage): stage is WaitingStage {
  return (WaitingStages as readonly Stage[]).includes(stage);
}

function position(stage: Stage): number {
  return forward.indexOf(stage);
}

export function requiredStages(optional: readonly OptionalStage[]): Stage[] {
  return forward.filter((stage) => stage === "Offer" || (optional as readonly Stage[]).includes(stage));
}

/** The required stages that a move from <from> to <to> would jump over. */
export function skippedStages(from: Stage, to: Stage, optional: readonly OptionalStage[]): Stage[] {
  const [start, end] = [position(from), position(to)];
  return requiredStages(optional).filter((stage) => position(stage) > start && position(stage) < end);
}

export function ensureCanMove(from: Stage, to: Stage, optional: readonly OptionalStage[]): void {
  if (!isWaiting(from) || position(to) <= position(from)) {
    throw new InvalidStatusTransitionError("Application", from, to);
  }
  const skipped = skippedStages(from, to, optional);
  if (skipped.length > 0) {
    throw new BusinessRuleError(
      "required_stage_skipped",
      `${to} cannot follow ${from}: the opening requires ${Formats.join(skipped)} first.`,
      {
        extensions: { skipped },
      },
    );
  }
}

/** Rejection and withdrawal end any application that is still waiting. */
export function ensureCanLeave(from: Stage, to: "Rejected" | "Withdrawn"): void {
  if (!isWaiting(from)) {
    throw new InvalidStatusTransitionError("Application", from, to);
  }
}

export function nextStages(from: Stage, optional: readonly OptionalStage[]): MoveTarget[] {
  if (!isWaiting(from)) {
    return [];
  }
  return MoveTargets.filter((to) => position(to) > position(from) && skippedStages(from, to, optional).length === 0);
}

/** Scorecards are written before an offer is made. */
export function acceptsScorecards(stage: Stage): boolean {
  return stage === "Applied" || stage === "Screening" || stage === "Interview";
}
