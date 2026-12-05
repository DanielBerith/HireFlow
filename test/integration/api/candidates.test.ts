import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("candidates", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are added with a code in capitals and an email in lower case", async () => {
    const response = await t.client.post("/api/candidates", { code: "c-005", name: "Candidate 005", email: "Candidate5@Example.com" });
    expect(response.location).toBe("/api/candidates/5");
    expect(created(response)).toEqual({
      id: 5,
      code: "C-005",
      name: "Candidate 005",
      email: "candidate5@example.com",
      addedOn: "2026-03-02",
    });
  });

  it("have a unique code and email address", async () => {
    const taken = await t.client.post("/api/candidates", { code: "C-001", name: "Candidate 009", email: "candidate9@example.com" });
    expect(problem(taken, 409).detail).toBe("Candidate code C-001 is already in use.");
    const sameEmail = await t.client.post("/api/candidates", { code: "C-009", name: "Candidate 009", email: "CANDIDATE1@example.com" });
    expect(problem(sameEmail, 409).detail).toBe("Another candidate has the email address candidate1@example.com.");
    expect(problem(await t.client.put("/api/candidates/2", { name: "Candidate 002", email: "candidate1@example.com" }), 409).status).toBe(
      409,
    );
  });

  it("check their fields", async () => {
    const body = problem(await t.client.post("/api/candidates", { code: "C 1", name: "", email: "not-an-email" }), 400);
    expect(Object.keys(body.errors).sort()).toEqual(["code", "email", "name"]);
    expect(fieldErrors(body, "email")).toEqual(["Must be a valid email address."]);
  });

  it("change their name and email", async () => {
    const changed = ok(await t.client.put("/api/candidates/1", { name: "Candidate 001 B", email: "candidate1b@example.com" }));
    expect(changed).toMatchObject({ code: "C-001", name: "Candidate 001 B", email: "candidate1b@example.com" });
  });

  it("are found by code, name or email", async () => {
    const codes = async (query: string) => (await t.client.getOk(`/api/candidates?${query}`)).items.map((one: any) => one.code);
    expect(await codes("")).toEqual(["C-001", "C-002", "C-003", "C-004"]);
    expect(await codes("search=003")).toEqual(["C-003"]);
    expect(await codes("search=candidate4@")).toEqual(["C-004"]);
    expect(await codes("search=nobody")).toEqual([]);
    expect((await t.client.getOk("/api/candidates?pageSize=3")).hasNextPage).toBe(true);
  });

  it("show their applications", async () => {
    const first = await t.api.apply(Engineering, 1);
    await t.api.apply(Support, 1);
    ok(await t.client.post(`/api/applications/${first.id}/withdraw`));
    expect((await t.client.getOk("/api/candidates/1")).applications).toEqual([
      { applicationId: 1, openingId: Engineering, openingCode: "ENG-01", stage: "Withdrawn", isActive: false },
      { applicationId: 2, openingId: Support, openingCode: "SUP-01", stage: "Applied", isActive: true },
    ]);
  });
});
