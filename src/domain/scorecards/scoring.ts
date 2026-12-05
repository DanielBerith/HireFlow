import { BusinessRuleError } from "../common/errors.js";
import { round, sumBy } from "../common/numbers.js";
import type { Criterion } from "../openings/criteria.js";

export const Recommendations = ["StrongYes", "Yes", "No", "StrongNo"] as const;
export type Recommendation = (typeof Recommendations)[number];

export const Scores = { Min: 1, Max: 5 };

export interface CriterionScore {
  criterion: string;
  score: number;
}

/** The scores in the order of the criteria, each criterion scored once from 1 to 5. */
export function checkedScores(criteria: readonly Criterion[], scores: readonly CriterionScore[]): CriterionScore[] {
  const byName = new Map<string, number>();
  for (const { criterion, score } of scores) {
    const key = criterion.trim().toLowerCase();
    if (!criteria.some((one) => one.name.toLowerCase() === key)) {
      throw new BusinessRuleError("unknown_criterion", `${criterion} is not a criterion of this opening.`);
    }
    if (byName.has(key)) {
      throw new BusinessRuleError("duplicate_score", `${criterion} is scored twice.`);
    }
    if (!Number.isInteger(score) || score < Scores.Min || score > Scores.Max) {
      throw new BusinessRuleError(
        "invalid_score",
        `The score for ${criterion} must be a whole number from ${Scores.Min} to ${Scores.Max}.`,
      );
    }
    byName.set(key, score);
  }
  const missing = criteria.filter((one) => !byName.has(one.name.toLowerCase())).map((one) => one.name);
  if (missing.length > 0) {
    throw new BusinessRuleError("criterion_not_scored", `Every criterion needs a score; missing: ${missing.join(", ")}.`, {
      extensions: { missing },
    });
  }
  return criteria.map((one) => ({ criterion: one.name, score: byName.get(one.name.toLowerCase()) ?? 0 }));
}

/** The scores weighed by the criteria, on the same scale of 1 to 5. */
export function weightedScore(criteria: readonly Criterion[], scores: readonly CriterionScore[]): number {
  const totalWeight = sumBy(criteria, (one) => one.weight, 0);
  const points = sumBy(criteria, (one) => one.weight * (scores.find((s) => s.criterion === one.name)?.score ?? 0), 0);
  return round(points / totalWeight, 2);
}

export interface ScoredCard {
  weightedScore: number;
  recommendation: Recommendation;
}

export interface ScoreSummary {
  scorecards: number;
  averageScore: number | null;
  strongNos: number;
}

export function summarizeScores(cards: readonly ScoredCard[]): ScoreSummary {
  return {
    scorecards: cards.length,
    averageScore: cards.length === 0 ? null : round(sumBy(cards, (card) => card.weightedScore, 4) / cards.length, 2),
    strongNos: cards.filter((card) => card.recommendation === "StrongNo").length,
  };
}

export interface OfferPolicy {
  minScorecards: number;
  minAverageScore: number;
}

export interface OfferReadiness extends ScoreSummary, OfferPolicy {
  isReady: boolean;
  problems: string[];
}

/** An offer needs enough scorecards, a high enough average and no strong no. */
export function offerReadiness(policy: OfferPolicy, summary: ScoreSummary): OfferReadiness {
  const { minScorecards, minAverageScore } = policy;
  const { scorecards, averageScore, strongNos } = summary;
  const problems: string[] = [];
  if (scorecards < minScorecards) {
    problems.push(`It has ${scorecards} of the ${minScorecards} scorecards needed.`);
  }
  if (averageScore !== null && averageScore < minAverageScore) {
    problems.push(`The average score ${averageScore.toFixed(2)} is below ${minAverageScore.toFixed(2)}.`);
  }
  if (strongNos > 0) {
    problems.push(`${strongNos === 1 ? "A scorecard says" : `${strongNos} scorecards say`} strong no.`);
  }
  return { minScorecards, minAverageScore, ...summary, isReady: problems.length === 0, problems };
}

export function ensureOfferReady(readiness: OfferReadiness): void {
  if (!readiness.isReady) {
    throw new BusinessRuleError("offer_not_ready", `No offer yet. ${readiness.problems.join(" ")}`, {
      extensions: { problems: readiness.problems },
    });
  }
}
