import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created } from "../support/client.js";
import { Engineering, startApp, Support, type TestApp } from "../support/harness.js";

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const statuses = (responses: { status: number }[]) => responses.map((response) => response.status).sort();

  it("give a candidate one active application per opening", async () => {
    const apply = () => t.client.post("/api/applications", { openingId: Engineering, candidateId: 1 });
    expect(statuses(await Promise.all([apply(), apply(), apply()]))).toEqual([201, 409, 409]);
  });

  it("make one offer for the last place", async () => {
    const first = await t.api.apply(Support, 1);
    const second = await t.api.apply(Support, 2);
    for (const id of [first.id, second.id]) {
      created(await t.api.score(id, "interviewer1", { Service: 4 }));
    }
    const offers = await Promise.all([t.api.move(first.id, "Offer"), t.api.move(second.id, "Offer")]);
    expect(statuses(offers)).toEqual([200, 422]);
    expect((await t.api.opening(Support)).offersOut).toBe(1);
  });

  it("keep one scorecard per interviewer", async () => {
    const { id } = await t.api.apply(Support, 1);
    const score = () => t.api.score(id, "interviewer1", { Service: 4 });
    expect(statuses(await Promise.all([score(), score()]))).toEqual([201, 409]);
  });

  it("move an application once", async () => {
    const { id } = await t.api.apply(Engineering, 1);
    expect(statuses(await Promise.all([t.api.move(id, "Screening"), t.api.move(id, "Screening")]))).toEqual([200, 409]);
    expect((await t.api.application(id)).moves).toHaveLength(2);
  });
});
