import { describe, expect, it } from "vitest";
import {
  checkedScores,
  ensureOfferReady,
  offerReadiness,
  summarizeScores,
  weightedScore,
  type Recommendation,
} from "../../../src/domain/scorecards/scoring.js";
import { brokenRule, TwoCriteria } from "../support/test-data.js";

const card = (weightedScore: number, recommendation: Recommendation = "Yes") => ({ weightedScore, recommendation });

describe("scores", () => {
  it("are put in the order of the criteria, matching names without case", () => {
    expect(
      checkedScores(TwoCriteria, [
        { criterion: "communication", score: 3 },
        { criterion: " SKILLS ", score: 5 },
      ]),
    ).toEqual([
      { criterion: "Skills", score: 5 },
      { criterion: "Communication", score: 3 },
    ]);
  });

  it.each([
    [[{ criterion: "Skills", score: 4 }], "criterion_not_scored"],
    [
      [
        { criterion: "Skills", score: 4 },
        { criterion: "Humour", score: 4 },
      ],
      "unknown_criterion",
    ],
    [
      [
        { criterion: "Skills", score: 4 },
        { criterion: "skills", score: 3 },
      ],
      "duplicate_score",
    ],
    [
      [
        { criterion: "Skills", score: 6 },
        { criterion: "Communication", score: 3 },
      ],
      "invalid_score",
    ],
    [
      [
        { criterion: "Skills", score: 0 },
        { criterion: "Communication", score: 3 },
      ],
      "invalid_score",
    ],
    [
      [
        { criterion: "Skills", score: 2.5 },
        { criterion: "Communication", score: 3 },
      ],
      "invalid_score",
    ],
  ])("refuse %j with %s", (scores, code) => {
    expect(brokenRule(() => checkedScores(TwoCriteria, scores))).toBe(code);
  });

  it("name the criteria that were not scored", () => {
    expect(() => checkedScores(TwoCriteria, [])).toThrow("Every criterion needs a score; missing: Skills, Communication.");
  });

  it.each([
    [5, 5, 5],
    [1, 1, 1],
    [5, 1, 3.4],
    [4, 3, 3.6],
    [2, 5, 3.2],
  ])("weigh skills %d at 60 and communication %d at 40 as %d", (skills, communication, expected) => {
    const scores = [
      { criterion: "Skills", score: skills },
      { criterion: "Communication", score: communication },
    ];
    expect(weightedScore(TwoCriteria, scores)).toBe(expected);
  });

  it("round a weighted score to two decimals", () => {
    const criteria = [
      { name: "A", weight: 1 },
      { name: "B", weight: 1 },
      { name: "C", weight: 1 },
    ];
    const scores = [
      { criterion: "A", score: 5 },
      { criterion: "B", score: 4 },
      { criterion: "C", score: 4 },
    ];
    expect(weightedScore(criteria, scores)).toBe(4.33);
  });
});

describe("a summary of scorecards", () => {
  it("averages the weighted scores and counts strong noes", () => {
    expect(summarizeScores([card(4.2), card(3.5, "StrongNo"), card(3.1, "No")])).toEqual({
      scorecards: 3,
      averageScore: 3.6,
      strongNos: 1,
    });
  });

  it("has no average without scorecards", () => {
    expect(summarizeScores([])).toEqual({ scorecards: 0, averageScore: null, strongNos: 0 });
  });

  it("rounds the average half away from zero", () => {
    expect(summarizeScores([card(3.33), card(3.34)]).averageScore).toBe(3.34);
  });
});

describe("offer readiness", () => {
  const policy = { minScorecards: 2, minAverageScore: 3.5 };

  it("is ready with enough scorecards and a high enough average", () => {
    const readiness = offerReadiness(policy, summarizeScores([card(3.5), card(3.5)]));
    expect(readiness).toEqual({
      minScorecards: 2,
      minAverageScore: 3.5,
      scorecards: 2,
      averageScore: 3.5,
      strongNos: 0,
      isReady: true,
      problems: [],
    });
    expect(() => ensureOfferReady(readiness)).not.toThrow();
  });

  it("lists every problem at once", () => {
    const readiness = offerReadiness(policy, summarizeScores([card(3.2, "StrongNo")]));
    expect(readiness.problems).toEqual([
      "It has 1 of the 2 scorecards needed.",
      "The average score 3.20 is below 3.50.",
      "A scorecard says strong no.",
    ]);
    expect(readiness.isReady).toBe(false);
  });

  it("counts several strong noes", () => {
    const readiness = offerReadiness(policy, summarizeScores([card(4, "StrongNo"), card(4, "StrongNo")]));
    expect(readiness.problems).toEqual(["2 scorecards say strong no."]);
  });

  it("needs no scorecards when the opening asks for none", () => {
    expect(offerReadiness({ minScorecards: 0, minAverageScore: 4 }, summarizeScores([])).isReady).toBe(true);
    expect(offerReadiness({ minScorecards: 0, minAverageScore: 4 }, summarizeScores([card(3.9)])).isReady).toBe(false);
  });

  it("explains why an offer is refused", () => {
    const readiness = offerReadiness(policy, summarizeScores([]));
    try {
      ensureOfferReady(readiness);
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        code: "offer_not_ready",
        message: "No offer yet. It has 0 of the 2 scorecards needed.",
        extensions: { problems: ["It has 0 of the 2 scorecards needed."] },
      });
    }
  });
});
