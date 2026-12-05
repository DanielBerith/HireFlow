import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("reports", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
    const first = await t.api.apply(Engineering, 1);
    const second = await t.api.apply(Engineering, 2);
    t.later(48);
    await t.api.moveOk(first.id, "Screening");
    t.later(24);
    ok(await t.client.post(`/api/applications/${second.id}/reject`, { reason: "NotQualified" }));
    t.later(72);
    await t.api.moveOk(first.id, "Interview");
    const third = await t.api.apply(Support, 3);
    t.later(24);
    ok(await t.client.post(`/api/applications/${third.id}/withdraw`));
    t.later(24);
  });

  afterEach(async () => {
    await t.close();
  });

  it("give the time spent in each stage", async () => {
    expect(await t.client.getOk(`/api/reports/time-in-stage?openingId=${Engineering}`)).toEqual({
      from: null,
      to: null,
      applications: 2,
      stages: [
        { stage: "Applied", entered: 2, current: 0, averageDays: 2.5, medianDays: 2.5, maxDays: 3 },
        { stage: "Screening", entered: 1, current: 0, averageDays: 4, medianDays: 4, maxDays: 4 },
        { stage: "Interview", entered: 1, current: 1, averageDays: 2, medianDays: 2, maxDays: 2 },
        { stage: "Offer", entered: 0, current: 0, averageDays: null, medianDays: null, maxDays: null },
      ],
      timeToHire: { hires: 0, averageDays: null, medianDays: null },
    });
  });

  it("filter by department and by the day of application", async () => {
    expect((await t.client.getOk("/api/reports/time-in-stage?department=customer%20support")).applications).toBe(1);
    expect((await t.client.getOk("/api/reports/time-in-stage?from=2026-03-08")).applications).toBe(1);
    expect((await t.client.getOk("/api/reports/time-in-stage?to=2026-03-02")).applications).toBe(2);
    expect((await t.client.getOk("/api/reports/time-in-stage?from=2026-03-02&to=2026-03-02")).from).toBe("2026-03-02");
    expect(fieldErrors(problem(await t.client.get("/api/reports/time-in-stage?from=2026-03-09&to=2026-03-08"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("count the time to hire", async () => {
    const { id } = await t.api.apply(Support, 4);
    t.later(24);
    await t.api.moveOk(id, "Offer");
    t.later(48);
    await t.api.moveOk(id, "Hired");
    expect((await t.client.getOk(`/api/reports/time-in-stage?openingId=${Support}`)).timeToHire).toEqual({
      hires: 1,
      averageDays: 3,
      medianDays: 3,
    });
  });

  it("split the time in stage by opening, a page at a time", async () => {
    const page = await t.client.getOk("/api/reports/time-in-stage/openings?pageSize=1");
    expect(page).toMatchObject({ totalCount: 2, hasNextPage: true });
    expect(page.items[0]).toMatchObject({ openingId: Engineering, openingCode: "ENG-01", title: "Backend Developer", applications: 2 });
    const support = await t.client.getOk(`/api/reports/time-in-stage/openings?openingId=${Support}`);
    expect(support.items.map((one: any) => [one.openingCode, one.applications, one.stages[0].averageDays])).toEqual([["SUP-01", 1, 1]]);
    expect((await t.client.getOk("/api/reports/time-in-stage/openings?openingId=99")).items).toEqual([]);
    expect((await t.client.getOk("/api/reports/time-in-stage/openings?department=analytics")).totalCount).toBe(0);
  });

  it("count rejections by reason, and withdrawals", async () => {
    const fourth = await t.api.apply(Support, 4);
    ok(await t.client.post(`/api/applications/${fourth.id}/reject`, { reason: "SalaryMismatch" }));
    const fifth = await t.api.apply(Engineering, 3);
    ok(await t.client.post(`/api/applications/${fifth.id}/reject`, { reason: "NotQualified" }));
    expect(await t.client.getOk("/api/reports/rejections")).toEqual({
      rejected: 3,
      withdrawn: 1,
      reasons: [
        { reason: "NotQualified", count: 2, share: 0.6667 },
        { reason: "SalaryMismatch", count: 1, share: 0.3333 },
      ],
    });
    expect(await t.client.getOk(`/api/reports/rejections?openingId=${Support}&to=2026-03-08`)).toEqual({
      rejected: 0,
      withdrawn: 1,
      reasons: [],
    });
  });
});
