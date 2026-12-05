import { z } from "zod";
import type { Stage } from "../../domain/applications/pipeline.js";
import { Candidate, type CandidateState } from "../../domain/candidates/candidate.js";
import { dateOf } from "../../domain/common/dates.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, email, object, pagingShape, parse, query, text } from "../common/validation.js";
import { candidateWith, openingWith, type AppUnitOfWork, type Tx } from "../repositories.js";

const details = { name: text(Candidate.NameMaxLength), email: email(Candidate.EmailMaxLength) };

const createRequest = object({ code: code(Candidate.CodeMaxLength), ...details });

const changeRequest = object(details);

const candidateQuery = z.object({ search: query.text(), ...pagingShape });

export type CandidateDto = Omit<CandidateState, "version">;

export interface CandidateApplicationDto {
  applicationId: number;
  openingId: number;
  openingCode: string;
  stage: Stage;
  isActive: boolean;
}

export interface CandidateDetailDto extends CandidateDto {
  applications: CandidateApplicationDto[];
}

export class CandidateService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<CandidateDto> {
    const filter = parse(candidateQuery, input);
    return this.#uow.read((tx) => mapPage(tx.candidates.list(filter), candidateDto));
  }

  get(id: number): CandidateDetailDto {
    return this.#uow.read((tx) => detailDto(tx, candidateWith(tx, id)));
  }

  create(actor: string, input: unknown): Promise<CandidateDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const candidate = Candidate.create(request.code, request, dateOf(tx.now));
      if (tx.candidates.codeTaken(candidate.code)) {
        throw new ConflictError(`Candidate code ${candidate.code} is already in use.`);
      }
      ensureEmailFree(tx, candidate.state.email, 0);
      tx.candidates.add(candidate);
      tx.save();
      return candidateDto(candidate);
    });
  }

  change(actor: string, id: number, input: unknown): Promise<CandidateDto> {
    const request = parse(changeRequest, input);
    return this.#uow.write(actor, (tx) => {
      const candidate = candidateWith(tx, id);
      candidate.change(request);
      ensureEmailFree(tx, candidate.state.email, id);
      return candidateDto(candidate);
    });
  }
}

function ensureEmailFree(tx: Tx, email: string, exceptId: number): void {
  if (tx.candidates.emailTaken(email, exceptId)) {
    throw new ConflictError(`Another candidate has the email address ${email}.`);
  }
}

export function candidateDto(candidate: Candidate): CandidateDto {
  const { version: _version, ...state } = candidate.state;
  return { ...state, id: candidate.id };
}

function detailDto(tx: Tx, candidate: Candidate): CandidateDetailDto {
  const applications = tx.applications.ofCandidate(candidate.id).map(({ id, state }) => ({
    applicationId: id,
    openingId: state.openingId,
    openingCode: openingWith(tx, state.openingId).code,
    stage: state.stage,
    isActive: state.isActive,
  }));
  return { ...candidateDto(candidate), applications };
}
