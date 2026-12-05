import { describe, expect, it } from "vitest";
import { Application } from "../../../src/domain/applications/application.js";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { offerReadiness, summarizeScores } from "../../../src/domain/scorecards/scoring.js";
import { application, at, brokenRule, hours, interviewed, Now, offered, opening, ready } from "../support/test-data.js";

describe("an application", () => {
  it("starts in Applied with its first move", () => {
    const created = application(opening(), 3);
    expect(created.state).toMatchObject({
      openingId: 1,
      candidateId: 3,
      stage: "Applied",
      isActive: true,
      appliedAt: Now,
      stageEnteredAt: Now,
      closedAt: null,
    });
    expect(created.moves.map((move) => move.state)).toEqual([{ from: null, to: "Applied", movedAt: Now, actor: "user1", note: null }]);
  });

  it("is refused by an opening that is not open", () => {
    const paused = opening();
    paused.hold();
    expect(brokenRule(() => Application.create(paused, 3, at(Now)))).toBe("opening_on_hold");
  });

  it("moves through the required stages and records each move", () => {
    const moving = application();
    moving.advance("Screening", opening(), at(hours(1), "Phone call went well"));
    moving.advance("Interview", opening(), at(hours(5)));
    expect(moving.state).toMatchObject({ stage: "Interview", stageEnteredAt: hours(5), isActive: true });
    expect(moving.moves.map((move) => [move.state.from, move.state.to, move.state.note])).toEqual([
      [null, "Applied", null],
      ["Applied", "Screening", "Phone call went well"],
      ["Screening", "Interview", null],
    ]);
    expect(moving.dequeueEvents()).toEqual([
      { type: "ApplicationMoved", occurredAt: hours(1), applicationId: 7, openingId: 1, candidateId: 3, from: "Applied", to: "Screening" },
      {
        type: "ApplicationMoved",
        occurredAt: hours(5),
        applicationId: 7,
        openingId: 1,
        candidateId: 3,
        from: "Screening",
        to: "Interview",
      },
    ]);
  });

  it("cannot skip a required stage", () => {
    expect(brokenRule(() => application().advance("Interview", opening(), at(hours(1))))).toBe("required_stage_skipped");
  });

  it("can skip a stage the opening leaves out", () => {
    const relaxed = opening({ requiredStages: ["Interview"] });
    const skipping = application(relaxed);
    skipping.advance("Interview", relaxed, at(hours(1)));
    expect(skipping.state.stage).toBe("Interview");
  });

  it("cannot move back", () => {
    const later = interviewed();
    expect(() => later.advance("Screening", opening(), at(hours(9)))).toThrow(InvalidStatusTransitionError);
  });

  it("cannot move before it entered its stage", () => {
    const moving = application();
    expect(brokenRule(() => moving.advance("Screening", opening(), at(hours(-1))))).toBe("move_in_past");
  });

  it("keeps notes to 500 characters", () => {
    expect(brokenRule(() => application().advance("Screening", opening(), at(hours(1), "x".repeat(501))))).toBe("too_long");
  });
});

describe("an offer", () => {
  it("takes a place and announces itself", () => {
    const on = opening();
    const offer = interviewed(on);
    const readiness = offerReadiness(
      on.state,
      summarizeScores([
        { weightedScore: 4, recommendation: "Yes" },
        { weightedScore: 3.8, recommendation: "Yes" },
      ]),
    );
    offer.makeOffer(on, readiness, at(hours(3)));
    expect([offer.state.stage, on.state.offersOut]).toEqual(["Offer", 1]);
    expect(offer.dequeueEvents().map((event) => event.type)).toEqual(["ApplicationMoved", "OfferMade"]);
  });

  it("carries the average score in its event", () => {
    const on = opening({ minScorecards: 1 });
    const offer = interviewed(on);
    offer.makeOffer(on, offerReadiness(on.state, summarizeScores([{ weightedScore: 4.4, recommendation: "StrongYes" }])), at(hours(3)));
    expect(offer.dequeueEvents()[1]).toMatchObject({ type: "OfferMade", averageScore: 4.4 });
  });

  it("needs the scorecards the opening asks for", () => {
    const on = opening();
    const offer = interviewed(on);
    const readiness = offerReadiness(on.state, summarizeScores([{ weightedScore: 4, recommendation: "Yes" }]));
    expect(brokenRule(() => offer.makeOffer(on, readiness, at(hours(3))))).toBe("offer_not_ready");
    expect([offer.state.stage, on.state.offersOut]).toEqual(["Interview", 0]);
  });

  it("checks the order before the scores", () => {
    const on = opening();
    expect(brokenRule(() => application(on).makeOffer(on, ready, at(hours(1))))).toBe("required_stage_skipped");
  });

  it("needs a free place", () => {
    const on = opening({ headcount: 1 });
    offered(on);
    const second = interviewed(on);
    expect(brokenRule(() => second.makeOffer(on, ready, at(hours(4))))).toBe("no_places_left");
  });
});

describe("a hire", () => {
  it("closes the application, counts on the opening and announces the start date", () => {
    const on = opening();
    const hired = offered(on);
    hired.hire(on, "2026-04-01", at(hours(4)));
    expect(hired.state).toMatchObject({ stage: "Hired", isActive: false, startDate: "2026-04-01", closedAt: hours(4) });
    expect(on.state).toMatchObject({ hired: 1, offersOut: 0 });
    expect(hired.dequeueEvents()).toEqual([
      { type: "ApplicationMoved", occurredAt: hours(4), applicationId: 7, openingId: 1, candidateId: 3, from: "Offer", to: "Hired" },
      { type: "CandidateHired", occurredAt: hours(4), applicationId: 7, openingId: 1, candidateId: 3, startDate: "2026-04-01" },
    ]);
  });

  it("follows an offer only", () => {
    const on = opening();
    expect(brokenRule(() => interviewed(on).hire(on, "2026-04-01", at(hours(4))))).toBe("required_stage_skipped");
  });

  it.each(["2026-03-15", "2027-03-17"])("refuses the start date %s", (startDate) => {
    const on = opening();
    expect(brokenRule(() => offered(on).hire(on, startDate, at(hours(4))))).toBe("invalid_start_date");
  });

  it("can start today", () => {
    const on = opening();
    const hired = offered(on);
    hired.hire(on, "2026-03-16", at(hours(4)));
    expect(hired.state.startDate).toBe("2026-03-16");
  });

  it("ends the application: no more moves", () => {
    const on = opening();
    const hired = offered(on);
    hired.hire(on, "2026-04-01", at(hours(4)));
    expect(() => hired.reject("Other", on, at(hours(5), "Changed our mind"))).toThrow(InvalidStatusTransitionError);
    expect(() => hired.withdraw(on, at(hours(5)))).toThrow(InvalidStatusTransitionError);
  });
});

describe("a rejection", () => {
  it("records the reason and the note", () => {
    const on = opening();
    const rejected = interviewed(on);
    rejected.reject("FailedAssessment", on, at(hours(6), "Scores below the bar"));
    expect(rejected.state).toMatchObject({
      stage: "Rejected",
      isActive: false,
      rejectionReason: "FailedAssessment",
      closeNote: "Scores below the bar",
      closedAt: hours(6),
    });
    expect(rejected.dequeueEvents()).toMatchObject([{ type: "ApplicationMoved", from: "Interview", to: "Rejected" }]);
  });

  it("needs a note for another reason", () => {
    const on = opening();
    expect(brokenRule(() => application(on).reject("Other", on, at(hours(1))))).toBe("note_required");
    expect(brokenRule(() => application(on).reject("Other", on, at(hours(1), "  ")))).toBe("note_required");
  });

  it("takes back an offer and frees its place", () => {
    const on = opening({ headcount: 1 });
    const rejected = offered(on);
    rejected.reject("SalaryMismatch", on, at(hours(4)));
    expect([on.state.offersOut, on.placesLeft]).toEqual([0, 1]);
  });

  it("happens once", () => {
    const on = opening();
    const rejected = application(on);
    rejected.reject("NotQualified", on, at(hours(1)));
    expect(() => rejected.reject("NotQualified", on, at(hours(2)))).toThrow("Application cannot move from Rejected to Rejected.");
  });
});

describe("a withdrawal", () => {
  it("needs no reason", () => {
    const on = opening();
    const withdrawn = application(on);
    withdrawn.withdraw(on, at(hours(1)));
    expect(withdrawn.state).toMatchObject({ stage: "Withdrawn", isActive: false, closeNote: null, rejectionReason: null });
  });

  it("declines an offer and frees its place", () => {
    const on = opening({ headcount: 1 });
    const declined = offered(on);
    declined.withdraw(on, at(hours(4), "Declined the offer"));
    expect([declined.state.closeNote, on.state.offersOut]).toEqual(["Declined the offer", 0]);
  });

  it("belongs to the opening of the application", () => {
    expect(() => application(opening()).withdraw(opening({ id: 2 }), at(hours(1)))).toThrow("belongs to opening 1, not 2");
  });
});
