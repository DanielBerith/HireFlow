import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("scorecards", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("weigh the scores by the criteria of the opening", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    const response = await t.client.post(`/api/applications/${id}/scorecards`, {
      interviewer: "Interviewer1",
      scores: [
        { criterion: "communication", score: 5 },
        { criterion: "Skills", score: 3 },
      ],
      recommendation: "StrongYes",
      comment: "Clear answers",
    });
    expect(response.location).toBe("/api/scorecards/1");
    expect(created(response)).toEqual({
      id: 1,
      applicationId: id,
      openingId: Engineering,
      interviewer: "interviewer1",
      scores: [
        { criterion: "Skills", score: 3 },
        { criterion: "Communication", score: 5 },
      ],
      weightedScore: 3.8,
      recommendation: "StrongYes",
      comment: "Clear answers",
      submittedAt: "2026-03-02T09:00:00.000Z",
      revisedAt: null,
    });
    expect((await t.api.application(id)).averageScore).toBe(3.8);
  });

  it("are one per interviewer and application", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    created(await t.api.score(id, "interviewer1", { Skills: 3, Communication: 3 }));
    expect(problem(await t.api.score(id, "INTERVIEWER1", { Skills: 4, Communication: 4 }), 409).detail).toBe(
      "interviewer1 already scored application 1; revise that scorecard instead.",
    );
    const other = await t.api.apply(Support, 1);
    created(await t.api.score(other.id, "interviewer1", { Service: 4 }));
  });

  it("score every criterion of the opening, and nothing else", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(problem(await t.api.score(id, "interviewer1", { Skills: 3 }), 422)).toMatchObject({
      code: "criterion_not_scored",
      missing: ["Communication"],
    });
    expect(problem(await t.api.score(id, "interviewer1", { Skills: 3, Communication: 3, Humour: 5 }), 422).code).toBe("unknown_criterion");
    const body = problem(await t.api.score(id, "interviewer1", { Skills: 6, Communication: 0 }), 400);
    expect(Object.keys(body.errors)).toEqual(["scores[0].score", "scores[1].score"]);
    const empty = problem(
      await t.client.post(`/api/applications/${id}/scorecards`, { interviewer: "x", scores: [], recommendation: "Maybe" }),
      400,
    );
    expect(fieldErrors(empty, "scores")).toEqual(["Needs a score for every criterion."]);
    expect(fieldErrors(empty, "recommendation")).toEqual(["Must be one of: StrongYes, Yes, No, StrongNo."]);
  });

  it("are closed once an offer is made", async () => {
    const { id } = await t.api.apply(Support, 1);
    created(await t.api.score(id, "interviewer1", { Service: 4 }));
    await t.api.moveOk(id, "Offer");
    expect(problem(await t.api.score(id, "interviewer2", { Service: 4 }), 422).code).toBe("scoring_closed");
    const revise = { scores: [{ criterion: "Service", score: 1 }], recommendation: "No" };
    expect(problem(await t.client.put("/api/scorecards/1", revise), 422).detail).toBe(
      "The application is at Offer; scorecards are written before an offer.",
    );
  });

  it("can be revised before the offer", async () => {
    const { id } = await t.api.apply(Support, 1);
    created(await t.api.score(id, "interviewer1", { Service: 2 }, "No"));
    t.later(5);
    const revised = ok(
      await t.client.put("/api/scorecards/1", {
        scores: [{ criterion: "Service", score: 5 }],
        recommendation: "Yes",
        comment: "Second look",
      }),
    );
    expect(revised).toMatchObject({
      weightedScore: 5,
      recommendation: "Yes",
      comment: "Second look",
      revisedAt: "2026-03-02T14:00:00.000Z",
    });
    expect(
      problem(await t.client.put("/api/scorecards/9", { scores: [{ criterion: "Service", score: 5 }], recommendation: "Yes" }), 404).detail,
    ).toBe("Scorecard 9 was not found.");
  });

  it("are listed with filters", async () => {
    const first = await t.api.apply(Engineering, 1);
    const second = await t.api.apply(Support, 2);
    created(await t.api.score(first.id, "interviewer1", { Skills: 3, Communication: 3 }, "No"));
    created(await t.api.score(first.id, "interviewer2", { Skills: 4, Communication: 4 }));
    created(await t.api.score(second.id, "interviewer1", { Service: 4 }));
    const ids = async (query: string) => (await t.client.getOk(`/api/scorecards?${query}`)).items.map((one: any) => one.id);
    expect(await ids("")).toEqual([3, 2, 1]);
    expect(await ids(`applicationId=${first.id}`)).toEqual([2, 1]);
    expect(await ids(`openingId=${Support}`)).toEqual([3]);
    expect(await ids("interviewer=INTERVIEWER1")).toEqual([3, 1]);
    expect(await ids("recommendation=no")).toEqual([1]);
    expect((await t.client.getOk(`/api/applications/${first.id}/scorecards`)).items.map((one: any) => one.interviewer)).toEqual([
      "interviewer2",
      "interviewer1",
    ]);
    expect((await t.client.getOk("/api/scorecards/3")).interviewer).toBe("interviewer1");
  });
});
