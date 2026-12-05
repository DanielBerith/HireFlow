import { and, asc, count, desc, eq, gte, inArray, lt, lte, ne, or, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  ApplicationFilter,
  ApplicationRepository,
  CandidateFilter,
  CandidateRepository,
  OpeningFilter,
  OpeningRepository,
  ReportFilter,
  Repositories,
  ScorecardFilter,
  ScorecardRepository,
  StageCount,
} from "../../application/repositories.js";
import type { Application } from "../../domain/applications/application.js";
import type { Stage } from "../../domain/applications/pipeline.js";
import { Candidate } from "../../domain/candidates/candidate.js";
import { addDays, startOfDay, type DateOnly } from "../../domain/common/dates.js";
import type { Opening } from "../../domain/openings/opening.js";
import type { Scorecard } from "../../domain/scorecards/scorecard.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import {
  applicationMapping,
  candidateMapping,
  openingMapping,
  restoreApplication,
  restoreOpening,
  restoreScorecard,
  scorecardMapping,
} from "./mappings.js";
import { allOf, contains, countRows, equalsIgnoringCase, groupBy, Repository } from "./repository.js";
import { applications, candidates, openings, scorecards, stageMoves } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

const dayStart = (date: DateOnly) => startOfDay(date).toISOString();
const dayEnd = (date: DateOnly) => startOfDay(addDays(date, 1)).toISOString();

export class SqliteOpeningRepository extends Repository<Opening> implements OpeningRepository {
  protected readonly mapping = openingMapping;

  get(id: number): Opening | undefined {
    return this.#restore(this.db.select().from(openings).where(eq(openings.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, openings, eq(openings.code, code)) > 0;
  }

  list(filter: OpeningFilter): Paged<Opening> {
    const o = openings;
    const { search, status, department } = filter;
    const condition = allOf([
      search ? or(contains(o.code, search), contains(o.title, search)) : undefined,
      status === undefined ? undefined : eq(o.status, status),
      department === undefined ? undefined : equalsIgnoringCase(o.department, department),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(o).where(condition).orderBy(asc(o.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, o, condition));
  }

  #restore(rows: readonly (typeof openings.$inferSelect)[]): Opening[] {
    return rows.map((row) => this.loaded(row.id, () => restoreOpening(row)));
  }
}

function candidateSearch(search: string): SQL | undefined {
  return or(contains(candidates.code, search), contains(candidates.name, search), contains(candidates.email, search));
}

export class SqliteCandidateRepository extends Repository<Candidate> implements CandidateRepository {
  protected readonly mapping = candidateMapping;

  get(id: number): Candidate | undefined {
    return this.#restore(this.db.select().from(candidates).where(eq(candidates.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, candidates, eq(candidates.code, code)) > 0;
  }

  emailTaken(email: string, exceptId: number): boolean {
    return countRows(this.db, candidates, and(eq(candidates.email, email), ne(candidates.id, exceptId))) > 0;
  }

  list(filter: CandidateFilter): Paged<Candidate> {
    const condition = filter.search ? candidateSearch(filter.search) : undefined;
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(candidates).where(condition).orderBy(asc(candidates.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, candidates, condition));
  }

  #restore(rows: readonly (typeof candidates.$inferSelect)[]): Candidate[] {
    return rows.map((row) => this.loaded(row.id, () => Candidate.restore(row)));
  }
}

export class SqliteApplicationRepository extends Repository<Application> implements ApplicationRepository {
  protected readonly mapping = applicationMapping;

  get(id: number): Application | undefined {
    return this.#find(eq(applications.id, id))[0];
  }

  activeFor(openingId: number, candidateId: number): Application | undefined {
    const a = applications;
    return this.#find(and(eq(a.openingId, openingId), eq(a.candidateId, candidateId), eq(a.isActive, true)))[0];
  }

  wasHired(openingId: number, candidateId: number): boolean {
    const a = applications;
    return countRows(this.db, a, and(eq(a.openingId, openingId), eq(a.candidateId, candidateId), eq(a.stage, "Hired"))) > 0;
  }

  activeOf(openingId: number): Application[] {
    return this.#find(and(eq(applications.openingId, openingId), eq(applications.isActive, true)));
  }

  ofCandidate(candidateId: number): Application[] {
    return this.#find(eq(applications.candidateId, candidateId));
  }

  matching(filter: ReportFilter): Application[] {
    const a = applications;
    const { openingId, department, from, to } = filter;
    const inDepartment = (name: string) =>
      this.db.select({ id: openings.id }).from(openings).where(equalsIgnoringCase(openings.department, name));
    return this.#find(
      allOf([
        openingId === undefined ? undefined : eq(a.openingId, openingId),
        department === undefined ? undefined : inArray(a.openingId, inDepartment(department)),
        from === undefined ? undefined : gte(a.appliedAt, dayStart(from)),
        to === undefined ? undefined : lt(a.appliedAt, dayEnd(to)),
      ]),
    );
  }

  countByStage(openingId: number): StageCount[] {
    const { stage } = applications;
    const rows = this.db
      .select({ stage, count: count() })
      .from(applications)
      .where(eq(applications.openingId, openingId))
      .groupBy(stage)
      .all();
    return rows.map((row) => ({ stage: row.stage as Stage, count: row.count }));
  }

  list(filter: ApplicationFilter): Paged<Application> {
    const a = applications;
    const { openingId, candidateId, stage, isActive, search, appliedFrom, appliedTo, inStageSince } = filter;
    const matchingCandidates = (term: string) => this.db.select({ id: candidates.id }).from(candidates).where(candidateSearch(term));
    const condition = allOf([
      openingId === undefined ? undefined : eq(a.openingId, openingId),
      candidateId === undefined ? undefined : eq(a.candidateId, candidateId),
      stage === undefined ? undefined : eq(a.stage, stage),
      isActive === undefined ? undefined : eq(a.isActive, isActive),
      search ? inArray(a.candidateId, matchingCandidates(search)) : undefined,
      appliedFrom === undefined ? undefined : gte(a.appliedAt, dayStart(appliedFrom)),
      appliedTo === undefined ? undefined : lt(a.appliedAt, dayEnd(appliedTo)),
      inStageSince === undefined ? undefined : and(eq(a.isActive, true), lte(a.stageEnteredAt, inStageSince.toISOString())),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(a).where(condition).orderBy(desc(a.appliedAt), desc(a.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, a, condition));
  }

  #find(condition: SQL | undefined): Application[] {
    return this.#restore(this.db.select().from(applications).where(condition).orderBy(asc(applications.id)).all());
  }

  #restore(rows: readonly (typeof applications.$inferSelect)[]): Application[] {
    const ids = rows.map((row) => row.id);
    const m = stageMoves;
    const moves = groupBy(
      this.db.select().from(m).where(inArray(m.applicationId, ids)).orderBy(asc(m.id)).all(),
      (row) => row.applicationId,
    );
    return rows.map((row) => this.loaded(row.id, () => restoreApplication(row, moves.get(row.id) ?? [])));
  }
}

export class SqliteScorecardRepository extends Repository<Scorecard> implements ScorecardRepository {
  protected readonly mapping = scorecardMapping;

  get(id: number): Scorecard | undefined {
    return this.#find(eq(scorecards.id, id))[0];
  }

  ofApplication(applicationId: number): Scorecard[] {
    return this.#find(eq(scorecards.applicationId, applicationId));
  }

  byInterviewer(applicationId: number, interviewer: string): Scorecard | undefined {
    return this.#find(and(eq(scorecards.applicationId, applicationId), eq(scorecards.interviewer, interviewer)))[0];
  }

  countForOpening(openingId: number): number {
    return countRows(this.db, scorecards, eq(scorecards.openingId, openingId));
  }

  list(filter: ScorecardFilter): Paged<Scorecard> {
    const s = scorecards;
    const { applicationId, openingId, interviewer, recommendation } = filter;
    const condition = allOf([
      applicationId === undefined ? undefined : eq(s.applicationId, applicationId),
      openingId === undefined ? undefined : eq(s.openingId, openingId),
      interviewer === undefined ? undefined : equalsIgnoringCase(s.interviewer, interviewer),
      recommendation === undefined ? undefined : eq(s.recommendation, recommendation),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(s).where(condition).orderBy(desc(s.submittedAt), desc(s.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, s, condition));
  }

  #find(condition: SQL | undefined): Scorecard[] {
    return this.#restore(this.db.select().from(scorecards).where(condition).orderBy(asc(scorecards.id)).all());
  }

  #restore(rows: readonly (typeof scorecards.$inferSelect)[]): Scorecard[] {
    return rows.map((row) => this.loaded(row.id, () => restoreScorecard(row)));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    openings: new SqliteOpeningRepository(context),
    candidates: new SqliteCandidateRepository(context),
    applications: new SqliteApplicationRepository(context),
    scorecards: new SqliteScorecardRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
