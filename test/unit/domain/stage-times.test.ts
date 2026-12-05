import { describe, expect, it } from "vitest";
import { daysFrom, median, stageStats, stageTimes, timeToHire, visitsOf, type Move } from "../../../src/domain/reports/stage-times.js";

const day = (n: number, hour = 9) => new Date(Date.UTC(2026, 2, n, hour));

const hired: Move[] = [
  { to: "Applied", movedAt: day(1) },
  { to: "Screening", movedAt: day(3) },
  { to: "Interview", movedAt: day(8) },
  { to: "Offer", movedAt: day(10) },
  { to: "Hired", movedAt: day(12) },
];

const waiting: Move[] = [
  { to: "Applied", movedAt: day(2) },
  { to: "Interview", movedAt: day(4) },
];

const rejected: Move[] = [
  { to: "Applied", movedAt: day(5) },
  { to: "Screening", movedAt: day(6, 21) },
  { to: "Rejected", movedAt: day(7, 9) },
];

describe("stage times", () => {
  it("measure days between moments, never below zero", () => {
    expect(daysFrom(day(1), day(3))).toBe(2);
    expect(daysFrom(day(1, 9), day(1, 21))).toBe(0.5);
    expect(daysFrom(day(3), day(1))).toBe(0);
  });

  it("turn moves into stays, in time order", () => {
    expect(visitsOf([...hired].reverse())).toEqual([
      { stage: "Applied", enteredAt: day(1), leftAt: day(3) },
      { stage: "Screening", enteredAt: day(3), leftAt: day(8) },
      { stage: "Interview", enteredAt: day(8), leftAt: day(10) },
      { stage: "Offer", enteredAt: day(10), leftAt: day(12) },
    ]);
  });

  it("count the current stage up to now", () => {
    expect(stageTimes(waiting, day(9))).toEqual([
      { stage: "Applied", enteredAt: day(2), days: 2, isCurrent: false },
      { stage: "Interview", enteredAt: day(4), days: 5, isCurrent: true },
    ]);
  });

  it("stop at a rejection", () => {
    expect(stageTimes(rejected, day(20)).map((time) => [time.stage, time.days, time.isCurrent])).toEqual([
      ["Applied", 1.5, false],
      ["Screening", 0.5, false],
    ]);
  });

  it("are empty without moves", () => {
    expect(stageTimes([], day(1))).toEqual([]);
  });
});

describe("stage statistics", () => {
  it("give the count, average, median and maximum days per stage", () => {
    const stats = stageStats([hired, waiting, rejected], day(9));
    expect(stats).toEqual([
      { stage: "Applied", entered: 3, current: 0, averageDays: 1.83, medianDays: 2, maxDays: 2 },
      { stage: "Screening", entered: 2, current: 0, averageDays: 2.75, medianDays: 2.75, maxDays: 5 },
      { stage: "Interview", entered: 2, current: 1, averageDays: 3.5, medianDays: 3.5, maxDays: 5 },
      { stage: "Offer", entered: 1, current: 0, averageDays: 2, medianDays: 2, maxDays: 2 },
    ]);
  });

  it("leave a stage nobody reached empty", () => {
    expect(stageStats([waiting], day(9))[1]).toEqual({
      stage: "Screening",
      entered: 0,
      current: 0,
      averageDays: null,
      medianDays: null,
      maxDays: null,
    });
  });

  it.each([
    [[], null],
    [[4], 4],
    [[5, 1, 3], 3],
    [[4, 1, 3, 2], 2.5],
    [[0.333, 0.334], 0.33],
  ])("take the median of %j as %j", (values, expected) => {
    expect(median(values)).toBe(expected);
  });
});

describe("time to hire", () => {
  it("averages the days from application to hire", () => {
    expect(
      timeToHire([
        { appliedAt: day(1), hiredAt: day(12) },
        { appliedAt: day(2), hiredAt: day(6) },
        { appliedAt: day(1), hiredAt: day(31) },
      ]),
    ).toEqual({ hires: 3, averageDays: 15, medianDays: 11 });
  });

  it("is empty without hires", () => {
    expect(timeToHire([])).toEqual({ hires: 0, averageDays: null, medianDays: null });
  });
});
