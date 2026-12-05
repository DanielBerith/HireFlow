import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { checkedCriteria } from "../../../src/domain/openings/criteria.js";
import { Opening } from "../../../src/domain/openings/opening.js";
import { brokenRule, Now, opening, Today, TwoCriteria } from "../support/test-data.js";

describe("an opening", () => {
  it("starts open with every place free", () => {
    const created = opening({ requiredStages: ["Interview", "Screening"] });
    expect(created.state).toMatchObject({
      code: "ENG-01",
      status: "Open",
      headcount: 2,
      hired: 0,
      offersOut: 0,
      openedOn: Today,
      requiredStages: ["Screening", "Interview"],
    });
    expect(created.placesLeft).toBe(2);
  });

  it.each([
    [() => Opening.create("eng 01", 1, TwoCriteria, opening().state, Today), "invalid_code"],
    [() => Opening.create("ENG-02", 0, TwoCriteria, opening().state, Today), "out_of_range"],
    [() => Opening.create("ENG-02", 1.5, TwoCriteria, opening().state, Today), "out_of_range"],
    [() => Opening.create("ENG-02", 101, TwoCriteria, opening().state, Today), "out_of_range"],
    [() => opening({ title: " " }), "required"],
    [() => opening({ requiredStages: ["Screening", "Screening"] }), "duplicate_stage"],
    [() => opening({ minScorecards: 11 }), "out_of_range"],
    [() => opening({ minAverageScore: 5.5 }), "out_of_range"],
    [() => opening({ criteria: [] }), "invalid_criteria"],
  ])("refuses invalid terms (%#)", (act, code) => {
    expect(brokenRule(act)).toBe(code);
  });

  it("takes a code in capitals", () => {
    expect(Opening.create("eng-02", 1, TwoCriteria, opening().state, Today).code).toBe("ENG-02");
  });

  it("changes its terms until it closes", () => {
    const changed = opening();
    changed.change({ ...changed.state, title: "Senior Backend Developer", requiredStages: [] });
    expect(changed.state).toMatchObject({ title: "Senior Backend Developer", requiredStages: [] });
    changed.close("Budget cut", Today);
    expect(brokenRule(() => changed.change(changed.state))).toBe("opening_closed");
  });
});

describe("criteria", () => {
  it("are trimmed and checked", () => {
    expect(checkedCriteria([{ name: " Skills ", weight: 3 }])).toEqual([{ name: "Skills", weight: 3 }]);
  });

  it.each([
    [[{ name: "Skills", weight: 0 }], "out_of_range"],
    [[{ name: "Skills", weight: 101 }], "out_of_range"],
    [[{ name: "Skills", weight: 2.5 }], "invalid_weight"],
    [[{ name: "", weight: 2 }], "required"],
    [
      [
        { name: "Skills", weight: 2 },
        { name: "SKILLS", weight: 3 },
      ],
      "duplicate_criterion",
    ],
    [Array.from({ length: 11 }, (_, i) => ({ name: `C${i}`, weight: 1 })), "invalid_criteria"],
  ])("refuse %j", (criteria, code) => {
    expect(brokenRule(() => checkedCriteria(criteria))).toBe(code);
  });

  it("are fixed once a scorecard uses them", () => {
    const changed = opening();
    changed.changeCriteria([{ name: "Skills", weight: 1 }], 0);
    expect(changed.state.criteria).toEqual([{ name: "Skills", weight: 1 }]);
    expect(brokenRule(() => changed.changeCriteria(TwoCriteria, 1))).toBe("criteria_locked");
  });
});

describe("offers and hires", () => {
  it("hold places until the headcount is reached", () => {
    const filled = opening();
    filled.reserveOffer();
    filled.reserveOffer();
    expect([filled.state.offersOut, filled.placesLeft]).toEqual([2, 0]);
    expect(() => filled.reserveOffer()).toThrow("All 2 places of ENG-01 are taken: 0 hired and 2 offers out.");
  });

  it("free a place when an offer is declined", () => {
    const declined = opening({ headcount: 1 });
    declined.reserveOffer();
    declined.releaseOffer();
    expect(declined.placesLeft).toBe(1);
    declined.releaseOffer();
    expect(declined.state.offersOut).toBe(0);
  });

  it("fill the opening with the last hire, and say so once", () => {
    const filled = opening();
    filled.reserveOffer();
    filled.recordHire(Now);
    expect(filled.state).toMatchObject({ status: "Open", hired: 1, offersOut: 0 });
    expect(filled.dequeueEvents()).toEqual([]);
    filled.reserveOffer();
    filled.recordHire(Now);
    expect(filled.state).toMatchObject({ status: "Filled", hired: 2, filledOn: Today });
    expect(filled.dequeueEvents()).toEqual([{ type: "OpeningFilled", occurredAt: Now, openingId: 1, code: "ENG-01", headcount: 2 }]);
  });

  it("make no more offers once filled", () => {
    const filled = opening({ headcount: 1 });
    filled.reserveOffer();
    filled.recordHire(Now);
    expect(brokenRule(() => filled.reserveOffer())).toBe("headcount_filled");
    expect(brokenRule(() => filled.ensureAcceptsApplications())).toBe("headcount_filled");
  });

  it("need an offer before a hire", () => {
    expect(brokenRule(() => opening().recordHire(Now))).toBe("no_offer_out");
  });

  it("can still be accepted while the opening is on hold", () => {
    const paused = opening({ headcount: 1 });
    paused.reserveOffer();
    paused.hold();
    paused.recordHire(Now);
    expect(paused.state.status).toBe("Filled");
  });
});

describe("the headcount", () => {
  it("cannot drop below the hires and the offers out", () => {
    const busy = opening({ headcount: 3 });
    busy.reserveOffer();
    busy.recordHire(Now);
    busy.reserveOffer();
    expect(() => busy.changeHeadcount(1, Now)).toThrow("The headcount cannot be below 2: 1 hired and 1 offers out.");
    busy.changeHeadcount(2, Now);
    expect(busy.placesLeft).toBe(0);
  });

  it("reopens a filled opening when it grows", () => {
    const grown = opening({ headcount: 1 });
    grown.reserveOffer();
    grown.recordHire(Now);
    grown.dequeueEvents();
    grown.changeHeadcount(2, Now);
    expect(grown.state).toMatchObject({ status: "Open", filledOn: null, headcount: 2 });
    expect(grown.placesLeft).toBe(1);
  });

  it("fills an opening when it shrinks to the hires", () => {
    const shrunk = opening({ headcount: 3 });
    shrunk.reserveOffer();
    shrunk.recordHire(Now);
    shrunk.changeHeadcount(1, Now);
    expect(shrunk.state.status).toBe("Filled");
    expect(shrunk.dequeueEvents().map((event) => event.type)).toEqual(["OpeningFilled"]);
  });

  it("is a whole number from 1 to 100", () => {
    expect(brokenRule(() => opening().changeHeadcount(0, Now))).toBe("out_of_range");
    expect(brokenRule(() => opening().changeHeadcount(1.5, Now))).toBe("out_of_range");
  });
});

describe("holding and closing", () => {
  it("pauses applications and offers while on hold", () => {
    const paused = opening();
    paused.hold();
    expect(() => paused.ensureAcceptsApplications()).toThrow("Opening ENG-01 is on hold, so it cannot take applications.");
    expect(brokenRule(() => paused.reserveOffer())).toBe("opening_on_hold");
    paused.resume();
    expect(() => paused.reserveOffer()).not.toThrow();
  });

  it("resumes only from hold", () => {
    expect(brokenRule(() => opening().resume())).toBe("not_on_hold");
    const paused = opening();
    paused.hold();
    expect(() => paused.hold()).toThrow(InvalidStatusTransitionError);
  });

  it("closes with a reason, and then takes nothing more", () => {
    const closed = opening();
    closed.close("  Budget moved  ", Today);
    expect(closed.state).toMatchObject({ status: "Closed", closedOn: Today, closeReason: "Budget moved" });
    expect(brokenRule(() => closed.ensureAcceptsApplications())).toBe("opening_closed");
    expect(brokenRule(() => closed.changeHeadcount(3, Now))).toBe("opening_closed");
    expect(brokenRule(() => closed.changeCriteria(TwoCriteria, 0))).toBe("opening_closed");
    expect(() => closed.close("Again", Today)).toThrow(InvalidStatusTransitionError);
    expect(() => closed.hold()).toThrow(InvalidStatusTransitionError);
  });

  it("does not close while offers are out", () => {
    const busy = opening();
    busy.reserveOffer();
    expect(brokenRule(() => busy.close("Budget cut", Today))).toBe("offers_outstanding");
  });

  it("needs a reason to close", () => {
    expect(brokenRule(() => opening().close(" ", Today))).toBe("required");
  });

  it("can close once filled", () => {
    const filled = opening({ headcount: 1 });
    filled.reserveOffer();
    filled.recordHire(Now);
    filled.close("Done", Today);
    expect(filled.state.status).toBe("Closed");
  });
});
