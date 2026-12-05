import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { Engineering, startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/openings/99999",
    "/api/openings/99999/pipeline",
    "/api/candidates/99999",
    "/api/candidates/abc",
    "/api/applications/99999",
    "/api/applications/99999/offer-check",
    "/api/applications/99999/stage-times",
    "/api/scorecards/99999",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/openings", '{"code":'],
    ["/api/applications", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/candidates", "code=C-9", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/openings?status=Paused", "status"],
    ["/api/applications?stage=Lost", "stage"],
    ["/api/applications?isActive=maybe", "isActive"],
    ["/api/applications?minDaysInStage=-1", "minDaysInStage"],
    ["/api/applications?openingId=0", "openingId"],
    ["/api/scorecards?recommendation=Maybe", "recommendation"],
    ["/api/reports/time-in-stage?from=soon", "from"],
    ["/api/reports/rejections?openingId=x", "openingId"],
    ["/api/candidates?pageSize=101", "pageSize"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(problem(await t.api.move(id, "Offer"), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "required_stage_skipped",
      detail: "Offer cannot follow Applied: the opening requires Screening and Interview first.",
    });
  });
});
