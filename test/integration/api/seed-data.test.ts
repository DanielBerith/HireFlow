import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Stages } from "../../../src/domain/applications/pipeline.js";
import { OpeningStatuses } from "../../../src/domain/openings/opening.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ seed: true });
  });

  afterAll(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;
  const distinct = (values: string[]) => [...new Set(values)].sort();

  it("has openings in every status", async () => {
    const openings = await items("/api/openings");
    expect(distinct(openings.map((one) => one.status))).toEqual([...OpeningStatuses].sort());
    expect(openings.find((one) => one.code === "ENG-01")).toMatchObject({ hired: 1, offersOut: 1, placesLeft: 0 });
  });

  it("has applications in every stage, with every kind of ending", async () => {
    const applications = await items("/api/applications?pageSize=100");
    expect(distinct(applications.map((one) => one.stage))).toEqual([...Stages].sort());
    expect(distinct(applications.filter((one) => one.rejectionReason).map((one) => one.rejectionReason))).toEqual([
      "FailedAssessment",
      "NotEnoughExperience",
      "PositionClosed",
    ]);
  });

  it("has an application that skipped a stage the opening leaves out", async () => {
    const skipped = await t.client.getOk("/api/applications/8");
    expect([skipped.openingCode, skipped.moves.map((move: any) => move.to)]).toEqual(["DAT-01", ["Applied", "Interview"]]);
  });

  it("has a candidate who applied again after a rejection", async () => {
    const stages = (await items("/api/applications?candidateId=2")).map((one) => one.stage);
    expect(stages).toEqual(["Applied", "Rejected"]);
  });

  it("has an application that is not ready for an offer", async () => {
    const check = await t.client.getOk("/api/applications/11/offer-check");
    expect(check).toMatchObject({ stage: "Interview", scorecards: 1, isReady: false, canMakeOffer: false });
  });

  it("has a report with time in every stage", async () => {
    const report = await t.client.getOk("/api/reports/time-in-stage");
    expect(report.stages.every((stage: any) => stage.entered > 0)).toBe(true);
    expect(report.timeToHire.hires).toBe(2);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    const { items: all } = await other.client.getOk("/api/applications?pageSize=100");
    expect(distinct(all.map((one: any) => one.stage))).toEqual([...Stages].sort());
    await other.close();
  });
});
