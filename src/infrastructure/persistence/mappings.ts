import { Application, StageMove, type RejectionReason } from "../../domain/applications/application.js";
import type { Stage } from "../../domain/applications/pipeline.js";
import type { Candidate } from "../../domain/candidates/candidate.js";
import { Opening, type OpeningStatus } from "../../domain/openings/opening.js";
import type { Recommendation } from "../../domain/scorecards/scoring.js";
import { Scorecard } from "../../domain/scorecards/scorecard.js";
import type { AggregateMapping } from "./change-tracker.js";
import { toDate, toIso } from "./repository.js";
import { applications, candidates, openings, scorecards, stageMoves } from "./schema.js";

export const openingMapping: AggregateMapping<Opening> = {
  entityType: "Opening",
  table: openings,
  row: ({ state }) => {
    const { id: _id, version: _version, ...row } = state;
    return { ...row, requiredStages: [...row.requiredStages], criteria: row.criteria.map((one) => ({ ...one })) };
  },
};

export const candidateMapping: AggregateMapping<Candidate> = {
  entityType: "Candidate",
  table: candidates,
  row: ({ state }) => {
    const { id: _id, version: _version, ...row } = state;
    return row;
  },
};

export const applicationMapping: AggregateMapping<Application> = {
  entityType: "Application",
  table: applications,
  row: ({ state }) => {
    const { id: _id, version: _version, appliedAt, stageEnteredAt, closedAt, ...row } = state;
    return {
      ...row,
      appliedAt: appliedAt.toISOString(),
      stageEnteredAt: stageEnteredAt.toISOString(),
      closedAt: toIso(closedAt),
    };
  },
  children: [
    {
      entityType: "StageMove",
      table: stageMoves,
      rows: (application) =>
        application.moves.map((move) => {
          const { from, to, movedAt, actor, note } = move.state;
          return {
            entity: move,
            row: { applicationId: application.id, fromStage: from, toStage: to, movedAt: movedAt.toISOString(), actor, note },
          };
        }),
    },
  ],
};

export const scorecardMapping: AggregateMapping<Scorecard> = {
  entityType: "Scorecard",
  table: scorecards,
  row: ({ state }) => {
    const { id: _id, version: _version, submittedAt, revisedAt, scores, ...row } = state;
    return { ...row, scores: scores.map((one) => ({ ...one })), submittedAt: submittedAt.toISOString(), revisedAt: toIso(revisedAt) };
  },
};

export function restoreOpening(row: typeof openings.$inferSelect): Opening {
  return Opening.restore({ ...row, status: row.status as OpeningStatus });
}

export function restoreApplication(row: typeof applications.$inferSelect, moves: readonly (typeof stageMoves.$inferSelect)[]): Application {
  return Application.restore(
    {
      ...row,
      stage: row.stage as Stage,
      rejectionReason: row.rejectionReason as RejectionReason | null,
      appliedAt: new Date(row.appliedAt),
      stageEnteredAt: new Date(row.stageEnteredAt),
      closedAt: toDate(row.closedAt),
    },
    moves.map(
      (move) =>
        new StageMove(move.id, {
          from: move.fromStage as Stage | null,
          to: move.toStage as Stage,
          movedAt: new Date(move.movedAt),
          actor: move.actor,
          note: move.note,
        }),
    ),
  );
}

export function restoreScorecard(row: typeof scorecards.$inferSelect): Scorecard {
  return Scorecard.restore({
    ...row,
    recommendation: row.recommendation as Recommendation,
    submittedAt: new Date(row.submittedAt),
    revisedAt: toDate(row.revisedAt),
  });
}
