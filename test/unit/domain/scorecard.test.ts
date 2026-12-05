import { describe, expect, it } from "vitest";
import { Scorecard } from "../../../src/domain/scorecards/scorecard.js";
import { application, at, brokenRule, hours, Now, offered, opening } from "../support/test-data.js";

const input = {
  scores: [
    { criterion: "Skills", score: 4 },
    { criterion: "Communication", score: 3 },
  ],
  recommendation: "Yes" as const,
  comment: "  Solid answers  ",
};

describe("a scorecard", () => {
  it("weighs its scores by the criteria of the opening", () => {
    const on = opening();
    const card = Scorecard.submit(application(on), on, " Interviewer1 ", input, Now);
    expect(card.state).toMatchObject({
      applicationId: 7,
      openingId: 1,
      interviewer: "interviewer1",
      weightedScore: 3.6,
      recommendation: "Yes",
      comment: "Solid answers",
      submittedAt: Now,
      revisedAt: null,
    });
  });

  it("is refused once an offer is made", () => {
    const on = opening();
    expect(brokenRule(() => Scorecard.submit(offered(on), on, "interviewer1", input, Now))).toBe("scoring_closed");
  });

  it("is refused for a closed application", () => {
    const on = opening();
    const closed = application(on);
    closed.withdraw(on, at(hours(1)));
    expect(() => Scorecard.submit(closed, on, "interviewer1", input, Now)).toThrow(
      "The application is at Withdrawn; scorecards are written before an offer.",
    );
  });

  it("checks the scores and the interviewer", () => {
    const on = opening();
    expect(brokenRule(() => Scorecard.submit(application(on), on, " ", input, Now))).toBe("required");
    const partial = { ...input, scores: [{ criterion: "Skills", score: 4 }] };
    expect(brokenRule(() => Scorecard.submit(application(on), on, "interviewer1", partial, Now))).toBe("criterion_not_scored");
  });

  it("can be revised before the offer, with a new weighted score", () => {
    const on = opening();
    const applied = application(on);
    const card = Scorecard.submit(applied, on, "interviewer1", input, Now);
    const better = {
      ...input,
      scores: [
        { criterion: "Skills", score: 5 },
        { criterion: "Communication", score: 5 },
      ],
      comment: null,
    };
    card.revise(applied, on, better, hours(2));
    expect(card.state).toMatchObject({ weightedScore: 5, comment: null, revisedAt: hours(2), submittedAt: Now });
  });

  it("cannot be revised after the offer", () => {
    const on = opening();
    const card = Scorecard.submit(application(on), on, "interviewer1", input, Now);
    expect(brokenRule(() => card.revise(offered(on), on, input, hours(5)))).toBe("scoring_closed");
  });
});
