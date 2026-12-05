import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("applications", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("start in Applied", async () => {
    const response = await t.client.post("/api/applications", { openingId: Engineering, candidateId: 1, note: "Referred by the team" });
    expect(response.location).toBe("/api/applications/1");
    expect(created(response)).toEqual({
      id: 1,
      openingId: Engineering,
      openingCode: "ENG-01",
      candidateId: 1,
      candidateCode: "C-001",
      candidateName: "Candidate 001",
      stage: "Applied",
      isActive: true,
      appliedAt: "2026-03-02T09:00:00.000Z",
      stageEnteredAt: "2026-03-02T09:00:00.000Z",
      daysInStage: 0,
      rejectionReason: null,
      closeNote: null,
      startDate: null,
      closedAt: null,
      scorecards: 0,
      averageScore: null,
      nextStages: ["Screening"],
      moves: [{ from: null, to: "Applied", movedAt: "2026-03-02T09:00:00.000Z", actor: "user1", note: "Referred by the team" }],
    });
  });

  it("are one active application per candidate and opening", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(problem(await t.client.post("/api/applications", { openingId: Engineering, candidateId: 1 }), 409).detail).toBe(
      "Candidate C-001 already has an active application for ENG-01.",
    );
    await t.api.apply(Support, 1);
    ok(await t.client.post(`/api/applications/${id}/reject`, { reason: "NotQualified" }));
    expect((await t.api.apply(Engineering, 1)).id).toBe(3);
  });

  it("are not taken from someone hired for the same opening", async () => {
    const { id } = await t.api.apply(Support, 1);
    await t.api.moveOk(id, "Offer", "Hired");
    ok(await t.client.put(`/api/openings/${Support}/headcount`, { headcount: 2 }));
    expect(problem(await t.client.post("/api/applications", { openingId: Support, candidateId: 1 }), 422)).toMatchObject({
      code: "already_hired",
      detail: "Candidate C-001 was hired for SUP-01.",
    });
  });

  it("need a known opening and candidate", async () => {
    expect(problem(await t.client.post("/api/applications", { openingId: 99, candidateId: 1 }), 404).detail).toBe(
      "Opening 99 was not found.",
    );
    expect(problem(await t.client.post("/api/applications", { openingId: 1, candidateId: 99 }), 404).detail).toBe(
      "Candidate 99 was not found.",
    );
    expect(Object.keys(problem(await t.client.post("/api/applications", { openingId: "1" }), 400).errors)).toEqual([
      "openingId",
      "candidateId",
    ]);
  });

  it("move through the stages in order and keep each move", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    t.later(26);
    const screened = ok(await t.api.move(id, "Screening", { note: "Good call" }));
    expect(screened).toMatchObject({ stage: "Screening", stageEnteredAt: "2026-03-03T11:00:00.000Z", nextStages: ["Interview"] });
    t.later(12);
    expect((await t.api.application(id)).daysInStage).toBe(0.5);
    const interviewed = await t.api.moveOk(id, "Interview");
    expect(interviewed.moves.map((move: any) => [move.from, move.to, move.note])).toEqual([
      [null, "Applied", null],
      ["Applied", "Screening", "Good call"],
      ["Screening", "Interview", null],
    ]);
    expect(t.events.received("ApplicationMoved").map((e: any) => `${e.from}>${e.to}`)).toEqual([
      "Applied>Screening",
      "Screening>Interview",
    ]);
  });

  it("cannot skip a required stage or go back", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(problem(await t.api.move(id, "Interview"), 422)).toMatchObject({
      code: "required_stage_skipped",
      detail: "Interview cannot follow Applied: the opening requires Screening first.",
      skipped: ["Screening"],
    });
    await t.api.moveOk(id, "Screening", "Interview");
    expect(problem(await t.api.move(id, "Screening"), 409).detail).toBe("Application cannot move from Interview to Screening.");
    expect(problem(await t.api.move(id, "Interview"), 409).code).toBe("invalid_status_transition");
  });

  it("skip the stages an opening leaves out", async () => {
    const { id } = await t.api.apply(Support, 1);
    expect((await t.api.application(id)).nextStages).toEqual(["Screening", "Interview", "Offer"]);
    created(await t.api.score(id, "interviewer1", { Service: 4 }));
    expect((await t.api.moveOk(id, "Offer")).stage).toBe("Offer");
  });

  it("check the move they are asked for", async () => {
    const { id } = await t.api.apply(Support, 1);
    expect(fieldErrors(problem(await t.api.move(id, "Rejected"), 400), "stage")).toEqual([
      "Must be one of: Screening, Interview, Offer, Hired.",
    ]);
    expect(fieldErrors(problem(await t.api.move(id, "Screening", { startDate: "2026-04-01" }), 400), "startDate")).toEqual([
      "Only a hire has a start date.",
    ]);
    expect(fieldErrors(problem(await t.api.move(id, "Hired"), 400), "startDate")).toEqual(["Required when the stage is Hired."]);
    expect(fieldErrors(problem(await t.api.move(id, "Hired", { startDate: "2026-02-30" }), 400), "startDate")).toEqual([
      "Must be a date in the form yyyy-mm-dd.",
    ]);
  });

  it("need enough scorecards and a high enough average for an offer", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    await t.api.moveOk(id, "Screening", "Interview");
    expect(problem(await t.api.move(id, "Offer"), 422)).toMatchObject({
      code: "offer_not_ready",
      problems: ["It has 0 of the 2 scorecards needed."],
    });
    created(await t.api.score(id, "interviewer1", { Skills: 3, Communication: 4 }));
    created(await t.api.score(id, "interviewer2", { Skills: 3, Communication: 3 }));
    expect(problem(await t.api.move(id, "Offer"), 422).problems).toEqual(["The average score 3.20 is below 3.50."]);
    ok(
      await t.client.put("/api/scorecards/2", {
        scores: [
          { criterion: "Skills", score: 5 },
          { criterion: "Communication", score: 3 },
        ],
        recommendation: "Yes",
      }),
    );
    const offer = await t.api.moveOk(id, "Offer");
    expect(offer).toMatchObject({ stage: "Offer", scorecards: 2, averageScore: 3.8, nextStages: ["Hired"] });
    expect(t.events.received("OfferMade")).toMatchObject([
      { applicationId: id, openingId: Engineering, candidateId: 1, averageScore: 3.8 },
    ]);
    expect((await t.api.opening(Engineering)).offersOut).toBe(1);
  });

  it("are blocked from an offer by a strong no", async () => {
    const { id } = await t.api.apply(Support, 1);
    created(await t.api.score(id, "interviewer1", { Service: 5 }, "StrongNo"));
    expect(problem(await t.api.move(id, "Offer"), 422).problems).toEqual(["A scorecard says strong no."]);
  });

  it("make no more offers than places", async () => {
    const first = await t.api.apply(Engineering, 1);
    const second = await t.api.apply(Engineering, 2);
    const third = await t.api.apply(Engineering, 3);
    await t.api.offer(first.id);
    await t.api.offer(second.id);
    await t.api.moveOk(third.id, "Screening", "Interview");
    created(await t.api.score(third.id, "interviewer1", { Skills: 5, Communication: 5 }));
    created(await t.api.score(third.id, "interviewer2", { Skills: 5, Communication: 5 }));
    expect(problem(await t.api.move(third.id, "Offer"), 422)).toMatchObject({
      code: "no_places_left",
      detail: "All 2 places of ENG-01 are taken: 0 hired and 2 offers out.",
    });
    ok(await t.client.post(`/api/applications/${second.id}/withdraw`, { note: "Declined the offer" }));
    expect((await t.api.moveOk(third.id, "Offer")).stage).toBe("Offer");
  });

  it("hire the candidate and fill the opening with the last hire", async () => {
    const first = await t.api.apply(Engineering, 1);
    const second = await t.api.apply(Engineering, 2);
    const third = await t.api.apply(Engineering, 3);
    await t.api.offer(first.id);
    const hired = ok(await t.api.move(first.id, "Hired", { startDate: "2026-04-01", note: "Accepted" }));
    expect(hired).toMatchObject({
      stage: "Hired",
      isActive: false,
      startDate: "2026-04-01",
      closedAt: "2026-03-02T09:00:00.000Z",
      nextStages: [],
    });
    expect((await t.api.opening(Engineering)).status).toBe("Open");
    await t.api.offer(second.id);
    await t.api.moveOk(second.id, "Hired");
    expect(await t.api.opening(Engineering)).toMatchObject({
      status: "Filled",
      hired: 2,
      offersOut: 0,
      filledOn: "2026-03-02",
      placesLeft: 0,
    });
    expect(t.events.received("CandidateHired").map((e: any) => e.applicationId)).toEqual([first.id, second.id]);
    expect(t.events.received("OpeningFilled")).toMatchObject([{ openingId: Engineering, code: "ENG-01", headcount: 2 }]);
    await t.api.moveOk(third.id, "Screening", "Interview");
    expect(problem(await t.api.move(third.id, "Offer"), 422).code).toBe("offer_not_ready");
    created(await t.api.score(third.id, "interviewer1", { Skills: 5, Communication: 5 }));
    created(await t.api.score(third.id, "interviewer2", { Skills: 5, Communication: 5 }));
    expect(problem(await t.api.move(third.id, "Offer"), 422)).toMatchObject({
      code: "headcount_filled",
      detail: "Opening ENG-01 is filled, so it cannot make offers.",
    });
    expect(problem(await t.client.post("/api/applications", { openingId: Engineering, candidateId: 4 }), 422).code).toBe(
      "headcount_filled",
    );
  });

  it("refuse a start date in the past", async () => {
    const { id } = await t.api.apply(Support, 1);
    await t.api.moveOk(id, "Offer");
    expect(problem(await t.api.move(id, "Hired", { startDate: "2026-03-01" }), 422).code).toBe("invalid_start_date");
  });

  it("are rejected with a reason", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(fieldErrors(problem(await t.client.post(`/api/applications/${id}/reject`, {}), 400), "reason")).toEqual(["Required."]);
    expect(fieldErrors(problem(await t.client.post(`/api/applications/${id}/reject`, { reason: "Rude" }), 400), "reason")[0]).toMatch(
      /^Must be one of: NotQualified/,
    );
    expect(problem(await t.client.post(`/api/applications/${id}/reject`, { reason: "Other" }), 422).code).toBe("note_required");
    const rejected = ok(await t.client.post(`/api/applications/${id}/reject`, { reason: "Other", note: "Role changed" }));
    expect(rejected).toMatchObject({
      stage: "Rejected",
      isActive: false,
      rejectionReason: "Other",
      closeNote: "Role changed",
      daysInStage: null,
    });
    expect(problem(await t.client.post(`/api/applications/${id}/withdraw`), 409).code).toBe("invalid_status_transition");
    expect(problem(await t.api.move(id, "Screening"), 409).code).toBe("invalid_status_transition");
  });

  it("free the place of an offer taken back", async () => {
    const { id } = await t.api.apply(Support, 1);
    await t.api.moveOk(id, "Offer");
    expect((await t.api.opening(Support)).placesLeft).toBe(0);
    ok(await t.client.post(`/api/applications/${id}/reject`, { reason: "SalaryMismatch" }));
    expect(await t.api.opening(Support)).toMatchObject({ offersOut: 0, placesLeft: 1 });
  });

  it("are withdrawn without a reason", async () => {
    const { id } = await t.api.apply(Support, 1);
    expect(ok(await t.client.post(`/api/applications/${id}/withdraw`))).toMatchObject({ stage: "Withdrawn", closeNote: null });
    expect(problem(await t.client.post("/api/applications/99/withdraw"), 404).detail).toBe("Application 99 was not found.");
  });

  it("are listed with filters", async () => {
    await t.api.apply(Engineering, 1);
    t.later(48);
    const second = await t.api.apply(Engineering, 2);
    const third = await t.api.apply(Support, 3);
    await t.api.moveOk(second.id, "Screening");
    ok(await t.client.post(`/api/applications/${third.id}/withdraw`));
    t.later(24 * 5);
    const ids = async (query: string) => (await t.client.getOk(`/api/applications?${query}`)).items.map((one: any) => one.id);
    expect(await ids("")).toEqual([3, 2, 1]);
    expect(await ids(`openingId=${Engineering}`)).toEqual([2, 1]);
    expect(await ids("stage=screening")).toEqual([2]);
    expect(await ids("isActive=false")).toEqual([3]);
    expect(await ids("candidateId=1")).toEqual([1]);
    expect(await ids("search=002")).toEqual([2]);
    expect(await ids("appliedFrom=2026-03-03")).toEqual([3, 2]);
    expect(await ids("appliedTo=2026-03-03")).toEqual([1]);
    expect(await ids("minDaysInStage=6")).toEqual([1]);
    expect(await ids("minDaysInStage=5")).toEqual([2, 1]);
    expect((await t.client.getOk("/api/applications?pageSize=2")).totalPages).toBe(2);
    expect(
      fieldErrors(problem(await t.client.get("/api/applications?appliedFrom=2026-03-05&appliedTo=2026-03-04"), 400), "appliedTo"),
    ).toEqual(["Must be on or after appliedFrom."]);
  });

  it("say whether an offer can be made", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(await t.client.getOk(`/api/applications/${id}/offer-check`)).toEqual({
      applicationId: id,
      stage: "Applied",
      placesLeft: 2,
      minScorecards: 2,
      minAverageScore: 3.5,
      scorecards: 0,
      averageScore: null,
      strongNos: 0,
      isReady: false,
      problems: ["It has 0 of the 2 scorecards needed."],
      canMakeOffer: false,
      blockers: ["An offer cannot follow Applied for ENG-01.", "It has 0 of the 2 scorecards needed."],
    });
    await t.api.moveOk(id, "Screening", "Interview");
    created(await t.api.score(id, "interviewer1", { Skills: 4, Communication: 4 }));
    created(await t.api.score(id, "interviewer2", { Skills: 4, Communication: 3 }));
    expect(await t.client.getOk(`/api/applications/${id}/offer-check`)).toMatchObject({ isReady: true, canMakeOffer: true, blockers: [] });
    ok(await t.client.post(`/api/openings/${Engineering}/hold`));
    expect((await t.client.getOk(`/api/applications/${id}/offer-check`)).blockers).toEqual(["Opening ENG-01 is OnHold."]);
  });

  it("show the days spent in each stage", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    t.later(36);
    await t.api.moveOk(id, "Screening");
    t.later(24);
    expect(await t.client.getOk(`/api/applications/${id}/stage-times`)).toEqual({
      applicationId: id,
      stage: "Screening",
      stages: [
        { stage: "Applied", enteredAt: "2026-03-02T09:00:00.000Z", days: 1.5, isCurrent: false },
        { stage: "Screening", enteredAt: "2026-03-03T21:00:00.000Z", days: 1, isCurrent: true },
      ],
      totalDays: 2.5,
    });
    ok(await t.client.post(`/api/applications/${id}/withdraw`));
    t.later(240);
    expect((await t.client.getOk(`/api/applications/${id}/stage-times`)).totalDays).toBe(2.5);
  });
});
