import { expect } from "vitest";
import { Application, type MoveContext } from "../../../src/domain/applications/application.js";
import type { OptionalStage } from "../../../src/domain/applications/pipeline.js";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import type { Criterion } from "../../../src/domain/openings/criteria.js";
import { Opening, type OpeningTerms } from "../../../src/domain/openings/opening.js";
import { offerReadiness, summarizeScores, type OfferReadiness } from "../../../src/domain/scorecards/scoring.js";

export const Today = "2026-03-16";
export const Now = new Date("2026-03-16T10:00:00Z");

export const TwoCriteria: Criterion[] = [
  { name: "Skills", weight: 60 },
  { name: "Communication", weight: 40 },
];

const terms: OpeningTerms = {
  title: "Backend Developer",
  department: "Engineering",
  requiredStages: ["Screening", "Interview"],
  minScorecards: 2,
  minAverageScore: 3.5,
};

export function opening(overrides: Partial<OpeningTerms & { id: number; headcount: number; criteria: Criterion[] }> = {}): Opening {
  const { id = 1, headcount = 2, criteria = TwoCriteria, ...changed } = overrides;
  const created = Opening.create("ENG-01", headcount, criteria, { ...terms, ...changed }, Today);
  created.assignId(id);
  return created;
}

export function hours(count: number): Date {
  return new Date(Now.getTime() + count * 3_600_000);
}

export function at(moment: Date, note: string | null = null): MoveContext {
  return { now: moment, actor: "user1", note };
}

/** An application to opening <on>, with id 7, that applied at <Now>. */
export function application(on: Opening = opening(), candidateId = 3): Application {
  const created = Application.create(on, candidateId, at(Now));
  created.assignId(7);
  return created;
}

export const ready: OfferReadiness = offerReadiness({ minScorecards: 0, minAverageScore: 0 }, summarizeScores([]));

/** An application of <on> that reached Interview, without events. */
export function interviewed(on: Opening = opening(), required: OptionalStage[] = ["Screening", "Interview"]): Application {
  const created = application(on);
  if (required.includes("Screening")) {
    created.advance("Screening", on, at(hours(1)));
  }
  created.advance("Interview", on, at(hours(2)));
  created.dequeueEvents();
  return created;
}

/** An application of <on> with an open offer, without events. */
export function offered(on: Opening = opening()): Application {
  const created = interviewed(on);
  created.makeOffer(on, ready, at(hours(3)));
  created.dequeueEvents();
  on.dequeueEvents();
  return created;
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
