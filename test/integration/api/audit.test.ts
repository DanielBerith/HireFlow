import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records every move of an application, and who made it", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    t.later(1);
    ok(await t.client.as("user7").post(`/api/applications/${id}/move`, { stage: "Screening" }));
    ok(await t.client.as("user8").post(`/api/applications/${id}/reject`, { reason: "NotQualified" }));
    expect((await audit(`entityType=Application&entityId=${id}`)).map((e) => [e.summary, e.actor])).toEqual([
      ["Stage changed from Screening to Rejected", "user8"],
      ["Stage changed from Applied to Screening", "user7"],
      ["Application created", "user1"],
    ]);
    expect((await audit("entityType=StageMove")).map((e) => e.summary)).toEqual([
      "StageMove created",
      "StageMove created",
      "StageMove created",
    ]);
  });

  it("records the changes of an opening", async () => {
    ok(await t.client.post(`/api/openings/${Support}/hold`));
    ok(await t.client.put(`/api/openings/${Support}/headcount`, { headcount: 3 }));
    expect((await audit(`entityType=Opening&entityId=${Support}`)).map((e) => e.summary)).toEqual([
      "Changed headcount",
      "Status changed from Open to OnHold",
      "Opening created",
    ]);
  });

  it("records scorecards and their revisions", async () => {
    const { id } = await t.api.apply(Support, 1);
    created(await t.api.score(id, "interviewer1", { Service: 2 }));
    ok(await t.client.put("/api/scorecards/1", { scores: [{ criterion: "Service", score: 4 }], recommendation: "Yes" }));
    const [revised] = await audit("entityType=Scorecard&action=Updated");
    expect(revised.summary).toBe("Changed weightedScore, scores, revisedAt");
    expect(revised.changes.weightedScore).toEqual({ from: 2, to: 4 });
  });

  it("filters by actor and time, and checks its filters", async () => {
    t.later(48);
    ok(await t.client.as("user9").post(`/api/openings/${Engineering}/hold`));
    expect((await audit("actor=USER9")).map((e) => e.summary)).toEqual(["Status changed from Open to OnHold"]);
    expect((await audit("from=2026-03-04")).map((e) => e.actor)).toEqual(["user9"]);
    expect((await audit("to=2026-03-03")).length).toBe(6);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("calls a request without an actor anonymous", async () => {
    const payload = { code: "C-009", name: "Candidate 009", email: "candidate9@example.com" };
    const response = await t.app.server.inject({ method: "POST", url: "/api/candidates", payload });
    expect(response.statusCode).toBe(201);
    expect((await audit("actor=anonymous")).map((e) => e.summary)).toEqual(["Candidate created"]);
  });
});
