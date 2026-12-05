import { isWaiting, WaitingStages, type Stage, type WaitingStage } from "../applications/pipeline.js";
import { round, sum } from "../common/numbers.js";

const dayMs = 86_400_000;

export interface Move {
  to: Stage;
  movedAt: Date;
}

/** A stay in one stage; <leftAt> is null while the application is still there. */
export interface Visit {
  stage: WaitingStage;
  enteredAt: Date;
  leftAt: Date | null;
}

export function daysFrom(from: Date, to: Date): number {
  return round(Math.max(0, to.getTime() - from.getTime()) / dayMs, 2);
}

/** The stays of one application, from its moves in any order. */
export function visitsOf(moves: readonly Move[]): Visit[] {
  const sorted = [...moves].sort((a, b) => a.movedAt.getTime() - b.movedAt.getTime());
  const visits: Visit[] = [];
  sorted.forEach((move, index) => {
    if (isWaiting(move.to)) {
      visits.push({ stage: move.to, enteredAt: move.movedAt, leftAt: sorted[index + 1]?.movedAt ?? null });
    }
  });
  return visits;
}

export interface StageTime {
  stage: WaitingStage;
  enteredAt: Date;
  days: number;
  isCurrent: boolean;
}

export function stageTimes(moves: readonly Move[], now: Date): StageTime[] {
  return visitsOf(moves).map(({ stage, enteredAt, leftAt }) => ({
    stage,
    enteredAt,
    days: daysFrom(enteredAt, leftAt ?? now),
    isCurrent: leftAt === null,
  }));
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return round(value ?? 0, 2);
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : round(sum(values, 4) / values.length, 2);
}

export interface StageStats {
  stage: WaitingStage;
  /** Applications that reached the stage. */
  entered: number;
  /** Applications that are in it now. */
  current: number;
  averageDays: number | null;
  medianDays: number | null;
  maxDays: number | null;
}

/** Time spent in each stage over many applications. Days still running count up to <now>. */
export function stageStats(histories: readonly (readonly Move[])[], now: Date): StageStats[] {
  const times = histories.flatMap((moves) => stageTimes(moves, now));
  return WaitingStages.map((stage) => {
    const here = times.filter((time) => time.stage === stage);
    const days = here.map((time) => time.days);
    return {
      stage,
      entered: here.length,
      current: here.filter((time) => time.isCurrent).length,
      averageDays: average(days),
      medianDays: median(days),
      maxDays: days.length === 0 ? null : Math.max(...days),
    };
  });
}

export interface HireTime {
  appliedAt: Date;
  hiredAt: Date;
}

export interface TimeToHire {
  hires: number;
  averageDays: number | null;
  medianDays: number | null;
}

export function timeToHire(hires: readonly HireTime[]): TimeToHire {
  const days = hires.map((hire) => daysFrom(hire.appliedAt, hire.hiredAt));
  return { hires: hires.length, averageDays: average(days), medianDays: median(days) };
}
