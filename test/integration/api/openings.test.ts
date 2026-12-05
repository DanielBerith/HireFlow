import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

const opening = {
  code: "dat-01",
  title: "Data Analyst",
  department: "Analytics",
  headcount: 1,
  criteria: [{ name: "Analysis", weight: 3 }],
};

describe("openings", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are created open, with defaults for the stages and the offer rules", async () => {
    const response = await t.client.post("/api/openings", opening);
    expect(response.location).toBe("/api/openings/3");
    expect(created(response)).toEqual({
      id: 3,
      code: "DAT-01",
      title: "Data Analyst",
      department: "Analytics",
      headcount: 1,
      requiredStages: ["Screening", "Interview"],
      criteria: [{ name: "Analysis", weight: 3 }],
      minScorecards: 2,
      minAverageScore: 3,
      status: "Open",
      hired: 0,
      offersOut: 0,
      openedOn: "2026-03-02",
      filledOn: null,
      closedOn: null,
      closeReason: null,
      placesLeft: 1,
    });
    expect(problem(await t.client.post("/api/openings", opening), 409).detail).toBe("Opening code DAT-01 is already in use.");
  });

  it("check what they are given", async () => {
    const body = problem(
      await t.client.post("/api/openings", {
        code: "A B",
        headcount: 0,
        criteria: [],
        requiredStages: ["Offer"],
        minScorecards: 11,
        minAverageScore: 3.555,
      }),
      400,
    );
    expect(Object.keys(body.errors).sort()).toEqual([
      "code",
      "criteria",
      "department",
      "headcount",
      "minAverageScore",
      "minScorecards",
      "requiredStages[0]",
      "title",
    ]);
    expect(fieldErrors(body, "criteria")).toEqual(["Needs at least one criterion."]);
    expect(fieldErrors(body, "requiredStages[0]")).toEqual(["Must be one of: Screening, Interview."]);
  });

  it("refuse criteria that appear twice", async () => {
    const twice = {
      ...opening,
      criteria: [
        { name: "Analysis", weight: 1 },
        { name: "analysis", weight: 2 },
      ],
    };
    expect(problem(await t.client.post("/api/openings", twice), 422).code).toBe("duplicate_criterion");
  });

  it("are listed with filters and pages", async () => {
    ok(await t.client.post(`/api/openings/${Support}/hold`));
    const codes = async (query: string) => (await t.client.getOk(`/api/openings?${query}`)).items.map((one: any) => one.code);
    expect(await codes("")).toEqual(["ENG-01", "SUP-01"]);
    expect(await codes("status=onhold")).toEqual(["SUP-01"]);
    expect(await codes("department=engineering")).toEqual(["ENG-01"]);
    expect(await codes("search=support")).toEqual(["SUP-01"]);
    expect(await codes("search=eng-")).toEqual(["ENG-01"]);
    const page = await t.client.getOk("/api/openings?pageSize=1&page=2");
    expect([page.items.length, page.totalCount, page.totalPages, page.hasPreviousPage, page.hasNextPage]).toEqual([1, 2, 2, true, false]);
  });

  it("change their terms and required stages", async () => {
    const changed = ok(
      await t.client.put(`/api/openings/${Engineering}`, {
        title: "Senior Backend Developer",
        department: "Engineering",
        requiredStages: ["Interview"],
        minScorecards: 3,
        minAverageScore: 4,
      }),
    );
    expect(changed).toMatchObject({
      title: "Senior Backend Developer",
      requiredStages: ["Interview"],
      minScorecards: 3,
      minAverageScore: 4,
    });
    const { id } = await t.api.apply(Engineering, 1);
    expect((await t.api.application(id)).nextStages).toEqual(["Screening", "Interview"]);
  });

  it("change their criteria until the first scorecard", async () => {
    const criteria = {
      criteria: [
        { name: "Skills", weight: 1 },
        { name: "Communication", weight: 1 },
        { name: "Teamwork", weight: 2 },
      ],
    };
    expect(ok(await t.client.put(`/api/openings/${Engineering}/criteria`, criteria)).criteria).toHaveLength(3);
    const { id } = await t.api.apply(Engineering, 1);
    created(await t.api.score(id, "interviewer1", { Skills: 4, Communication: 4, Teamwork: 3 }));
    expect(problem(await t.client.put(`/api/openings/${Engineering}/criteria`, criteria), 422)).toMatchObject({
      code: "criteria_locked",
      detail: "The criteria of ENG-01 are fixed: 1 scorecards use them.",
    });
  });

  it("change their headcount, but never below hires and offers", async () => {
    const { id } = await t.api.apply(Support, 1);
    await t.api.moveOk(id, "Offer");
    expect(problem(await t.client.put(`/api/openings/${Support}/headcount`, { headcount: 0 }), 400).errors.headcount).toEqual([
      "Must be between 1 and 100.",
    ]);
    await t.api.moveOk(id, "Hired");
    expect((await t.api.opening(Support)).status).toBe("Filled");
    const reopened = ok(await t.client.put(`/api/openings/${Support}/headcount`, { headcount: 2 }));
    expect(reopened).toMatchObject({ status: "Open", headcount: 2, filledOn: null, placesLeft: 1 });
    const second = await t.api.apply(Support, 2);
    await t.api.moveOk(second.id, "Offer");
    expect(problem(await t.client.put(`/api/openings/${Support}/headcount`, { headcount: 1 }), 422)).toMatchObject({
      code: "headcount_too_low",
      detail: "The headcount cannot be below 2: 1 hired and 1 offers out.",
    });
  });

  it("are put on hold and resumed", async () => {
    expect(ok(await t.client.post(`/api/openings/${Engineering}/hold`)).status).toBe("OnHold");
    expect(problem(await t.client.post("/api/applications", { openingId: Engineering, candidateId: 1 }), 422).code).toBe("opening_on_hold");
    expect(problem(await t.client.post(`/api/openings/${Engineering}/hold`), 409).code).toBe("invalid_status_transition");
    expect(ok(await t.client.post(`/api/openings/${Engineering}/resume`)).status).toBe("Open");
    expect(problem(await t.client.post(`/api/openings/${Engineering}/resume`), 422).code).toBe("not_on_hold");
  });

  it("close with a reason and reject the applications still waiting", async () => {
    const first = await t.api.apply(Engineering, 1);
    const second = await t.api.apply(Engineering, 2);
    ok(await t.client.post(`/api/applications/${second.id}/withdraw`));
    expect(fieldErrors(problem(await t.client.post(`/api/openings/${Engineering}/close`, {}), 400), "reason")).toEqual(["Required."]);
    const closed = ok(await t.client.post(`/api/openings/${Engineering}/close`, { reason: "Budget moved" }));
    expect(closed).toMatchObject({
      opening: { status: "Closed", closedOn: "2026-03-02", closeReason: "Budget moved" },
      rejectedApplicationIds: [first.id],
    });
    expect(await t.api.application(first.id)).toMatchObject({
      stage: "Rejected",
      rejectionReason: "PositionClosed",
      closeNote: "Opening closed: Budget moved",
    });
    expect((await t.api.application(second.id)).stage).toBe("Withdrawn");
    expect(problem(await t.client.post(`/api/openings/${Engineering}/close`, { reason: "Again" }), 409).code).toBe(
      "invalid_status_transition",
    );
    expect(problem(await t.client.put(`/api/openings/${Engineering}/headcount`, { headcount: 3 }), 422).code).toBe("opening_closed");
  });

  it("do not close while an offer is out", async () => {
    const { id } = await t.api.apply(Support, 1);
    await t.api.moveOk(id, "Offer");
    expect(problem(await t.client.post(`/api/openings/${Support}/close`, { reason: "Budget moved" }), 422).code).toBe("offers_outstanding");
    expect((await t.api.application(id)).stage).toBe("Offer");
  });

  it("show their pipeline", async () => {
    const first = await t.api.apply(Engineering, 1);
    await t.api.apply(Engineering, 2);
    const third = await t.api.apply(Engineering, 3);
    await t.api.moveOk(first.id, "Screening");
    ok(await t.client.post(`/api/applications/${third.id}/reject`, { reason: "NotQualified" }));
    expect(await t.client.getOk(`/api/openings/${Engineering}/pipeline`)).toEqual({
      openingId: Engineering,
      code: "ENG-01",
      status: "Open",
      headcount: 2,
      hired: 0,
      offersOut: 0,
      placesLeft: 2,
      active: 2,
      stages: { Applied: 1, Screening: 1, Interview: 0, Offer: 0, Hired: 0, Rejected: 1, Withdrawn: 0 },
    });
  });
});
