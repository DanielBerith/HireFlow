import type { Application } from "../domain/applications/application.js";
import type { Stage } from "../domain/applications/pipeline.js";
import type { Candidate } from "../domain/candidates/candidate.js";
import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Opening, OpeningStatus } from "../domain/openings/opening.js";
import type { Recommendation } from "../domain/scorecards/scoring.js";
import type { Scorecard } from "../domain/scorecards/scorecard.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { Transaction, UnitOfWork } from "./common/ports.js";

export interface OpeningFilter extends PageRequest {
  search?: string | undefined;
  status?: OpeningStatus | undefined;
  department?: string | undefined;
}

export interface OpeningRepository {
  get(id: number): Opening | undefined;
  codeTaken(code: string): boolean;
  list(filter: OpeningFilter): Paged<Opening>;
  add(opening: Opening): Opening;
}

export interface CandidateFilter extends PageRequest {
  search?: string | undefined;
}

export interface CandidateRepository {
  get(id: number): Candidate | undefined;
  codeTaken(code: string): boolean;
  emailTaken(email: string, exceptId: number): boolean;
  list(filter: CandidateFilter): Paged<Candidate>;
  add(candidate: Candidate): Candidate;
}

export interface ApplicationFilter extends PageRequest {
  openingId?: number | undefined;
  candidateId?: number | undefined;
  stage?: Stage | undefined;
  isActive?: boolean | undefined;
  /** Matches the code or name of the candidate. */
  search?: string | undefined;
  appliedFrom?: DateOnly | undefined;
  appliedTo?: DateOnly | undefined;
  /** Active applications that entered their stage at or before this moment. */
  inStageSince?: Date | undefined;
}

/** Applications for a report: of one opening or department, applied in a period. */
export interface ReportFilter {
  openingId?: number | undefined;
  department?: string | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface StageCount {
  stage: Stage;
  count: number;
}

export interface ApplicationRepository {
  get(id: number): Application | undefined;
  activeFor(openingId: number, candidateId: number): Application | undefined;
  wasHired(openingId: number, candidateId: number): boolean;
  activeOf(openingId: number): Application[];
  ofCandidate(candidateId: number): Application[];
  matching(filter: ReportFilter): Application[];
  countByStage(openingId: number): StageCount[];
  list(filter: ApplicationFilter): Paged<Application>;
  add(application: Application): Application;
}

export interface ScorecardFilter extends PageRequest {
  applicationId?: number | undefined;
  openingId?: number | undefined;
  interviewer?: string | undefined;
  recommendation?: Recommendation | undefined;
}

export interface ScorecardRepository {
  get(id: number): Scorecard | undefined;
  ofApplication(applicationId: number): Scorecard[];
  byInterviewer(applicationId: number, interviewer: string): Scorecard | undefined;
  countForOpening(openingId: number): number;
  list(filter: ScorecardFilter): Paged<Scorecard>;
  add(scorecard: Scorecard): Scorecard;
}

export interface Repositories extends AuditRepositories {
  openings: OpeningRepository;
  candidates: CandidateRepository;
  applications: ApplicationRepository;
  scorecards: ScorecardRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;
export type Tx = Transaction<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}

export function openingWith(tx: Tx, id: number): Opening {
  return found(tx.openings.get(id), "Opening", id);
}

export function candidateWith(tx: Tx, id: number): Candidate {
  return found(tx.candidates.get(id), "Candidate", id);
}

export function applicationWith(tx: Tx, id: number): Application {
  return found(tx.applications.get(id), "Application", id);
}
