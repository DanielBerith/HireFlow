import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { OptionalStage } from "../../domain/applications/pipeline.js";
import type { Criterion } from "../../domain/openings/criteria.js";
import type { CriterionScore } from "../../domain/scorecards/scoring.js";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const openings = sqliteTable(
  "openings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    title: text("title").notNull(),
    department: text("department").notNull(),
    headcount: integer("headcount").notNull(),
    requiredStages: text("required_stages", { mode: "json" }).$type<OptionalStage[]>().notNull(),
    criteria: text("criteria", { mode: "json" }).$type<Criterion[]>().notNull(),
    minScorecards: integer("min_scorecards").notNull(),
    minAverageScore: real("min_average_score").notNull(),
    status: text("status").notNull(),
    hired: integer("hired").notNull(),
    offersOut: integer("offers_out").notNull(),
    openedOn: text("opened_on").notNull(),
    filledOn: text("filled_on"),
    closedOn: text("closed_on"),
    closeReason: text("close_reason"),
  },
  (t) => [uniqueIndex("ux_openings_code").on(t.code), index("ix_openings_status").on(t.status)],
);

export const candidates = sqliteTable(
  "candidates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    addedOn: text("added_on").notNull(),
  },
  (t) => [uniqueIndex("ux_candidates_code").on(t.code), uniqueIndex("ux_candidates_email").on(t.email)],
);

export const applications = sqliteTable(
  "applications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    openingId: integer("opening_id")
      .notNull()
      .references(() => openings.id),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => candidates.id),
    stage: text("stage").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    appliedAt: text("applied_at").notNull(),
    stageEnteredAt: text("stage_entered_at").notNull(),
    rejectionReason: text("rejection_reason"),
    closeNote: text("close_note"),
    startDate: text("start_date"),
    closedAt: text("closed_at"),
  },
  (t) => [
    uniqueIndex("ux_applications_active")
      .on(t.openingId, t.candidateId)
      .where(sql`is_active = 1`),
    index("ix_applications_opening").on(t.openingId, t.stage),
    index("ix_applications_candidate").on(t.candidateId),
  ],
);

export const stageMoves = sqliteTable(
  "stage_moves",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id),
    fromStage: text("from_stage"),
    toStage: text("to_stage").notNull(),
    movedAt: text("moved_at").notNull(),
    actor: text("actor").notNull(),
    note: text("note"),
  },
  (t) => [index("ix_stage_moves_application").on(t.applicationId)],
);

export const scorecards = sqliteTable(
  "scorecards",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id),
    openingId: integer("opening_id")
      .notNull()
      .references(() => openings.id),
    interviewer: text("interviewer").notNull(),
    scores: text("scores", { mode: "json" }).$type<CriterionScore[]>().notNull(),
    weightedScore: real("weighted_score").notNull(),
    recommendation: text("recommendation").notNull(),
    comment: text("comment"),
    submittedAt: text("submitted_at").notNull(),
    revisedAt: text("revised_at"),
  },
  (t) => [uniqueIndex("ux_scorecards_interviewer").on(t.applicationId, t.interviewer), index("ix_scorecards_opening").on(t.openingId)],
);
