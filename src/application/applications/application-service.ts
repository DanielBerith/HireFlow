import { z } from "zod";
import {
  Application,
  RejectionReasons,
  type ApplicationState,
  type MoveContext,
  type StageMoveState,
} from "../../domain/applications/application.js";
import { MoveTargets, nextStages, Stages, type MoveTarget, type Stage } from "../../domain/applications/pipeline.js";
import { dateOf } from "../../domain/common/dates.js";
import { BusinessRuleError } from "../../domain/common/errors.js";
import type { Opening } from "../../domain/openings/opening.js";
import { daysFrom, stageTimes, type StageTime } from "../../domain/reports/stage-times.js";
import { offerReadiness, summarizeScores, type OfferReadiness } from "../../domain/scorecards/scoring.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, id, object, oneOf, optionalDate, optionalText, pagingShape, parse, query } from "../common/validation.js";
import { applicationWith, candidateWith, openingWith, type AppUnitOfWork, type Tx } from "../repositories.js";

const note = optionalText(Application.NoteMaxLength);

const applyRequest = object({ openingId: id(), candidateId: id(), note });

const moveRequest = object({ stage: oneOf(MoveTargets), note, startDate: optionalDate() });

const rejectRequest = object({ reason: oneOf(RejectionReasons), note });

const withdrawRequest = object({ note });

const applicationQuery = z
  .object({
    openingId: query.id(),
    candidateId: query.id(),
    stage: query.oneOf(Stages),
    isActive: query.boolean(),
    search: query.text(),
    appliedFrom: query.date(),
    appliedTo: query.date(),
    minDaysInStage: query.integer(0, 3650),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.appliedFrom, value.appliedTo, ctx, "appliedTo", "appliedFrom"));

const dayMs = 86_400_000;

export interface ApplicationDto extends Omit<ApplicationState, "version"> {
  openingCode: string;
  candidateCode: string;
  candidateName: string;
  /** Days in the current stage, while the application is waiting. */
  daysInStage: number | null;
  scorecards: number;
  averageScore: number | null;
  nextStages: MoveTarget[];
}

export interface ApplicationDetailDto extends ApplicationDto {
  moves: StageMoveState[];
}

export interface OfferCheckDto extends OfferReadiness {
  applicationId: number;
  stage: Stage;
  placesLeft: number;
  /** True when a move to Offer would succeed now. */
  canMakeOffer: boolean;
  blockers: string[];
}

export interface StageTimesDto {
  applicationId: number;
  stage: Stage;
  stages: StageTime[];
  totalDays: number;
}

export class ApplicationService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ApplicationDto> {
    const { minDaysInStage, ...filter } = parse(applicationQuery, input);
    return this.#uow.read((tx) => {
      const inStageSince = minDaysInStage === undefined ? undefined : new Date(tx.now.getTime() - minDaysInStage * dayMs);
      return mapPage(tx.applications.list({ ...filter, inStageSince }), (application) => applicationDto(tx, application));
    });
  }

  get(id: number): ApplicationDetailDto {
    return this.#uow.read((tx) => detailDto(tx, applicationWith(tx, id)));
  }

  apply(actor: string, input: unknown): Promise<ApplicationDetailDto> {
    const request = parse(applyRequest, input);
    return this.#uow.write(actor, (tx) => {
      const opening = openingWith(tx, request.openingId);
      const candidate = candidateWith(tx, request.candidateId);
      if (tx.applications.wasHired(opening.id, candidate.id)) {
        throw new BusinessRuleError("already_hired", `Candidate ${candidate.code} was hired for ${opening.code}.`);
      }
      if (tx.applications.activeFor(opening.id, candidate.id)) {
        throw new ConflictError(`Candidate ${candidate.code} already has an active application for ${opening.code}.`);
      }
      const application = tx.applications.add(Application.create(opening, candidate.id, contextOf(tx, request.note)));
      tx.save();
      return detailDto(tx, application);
    });
  }

  move(actor: string, id: number, input: unknown): Promise<ApplicationDetailDto> {
    const request = parse(moveRequest, input, (raw, add) => {
      const hasDate = raw["startDate"] !== undefined && raw["startDate"] !== null;
      if (raw["stage"] === "Hired" && !hasDate) {
        add("startDate", "Required when the stage is Hired.");
      } else if (raw["stage"] !== "Hired" && hasDate) {
        add("startDate", "Only a hire has a start date.");
      }
    });
    return this.#change(actor, id, (tx, application, opening) => {
      const context = contextOf(tx, request.note);
      switch (request.stage) {
        case "Screening":
        case "Interview":
          application.advance(request.stage, opening, context);
          break;
        case "Offer":
          application.makeOffer(opening, readinessOf(tx, application, opening), context);
          break;
        case "Hired":
          application.hire(opening, request.startDate ?? dateOf(tx.now), context);
          break;
      }
    });
  }

  reject(actor: string, id: number, input: unknown): Promise<ApplicationDetailDto> {
    const { reason, note } = parse(rejectRequest, input);
    return this.#change(actor, id, (tx, application, opening) => application.reject(reason, opening, contextOf(tx, note)));
  }

  withdraw(actor: string, id: number, input: unknown): Promise<ApplicationDetailDto> {
    const { note } = parse(withdrawRequest, input);
    return this.#change(actor, id, (tx, application, opening) => application.withdraw(opening, contextOf(tx, note)));
  }

  offerCheck(id: number): OfferCheckDto {
    return this.#uow.read((tx) => {
      const application = applicationWith(tx, id);
      const opening = openingWith(tx, application.state.openingId);
      const readiness = readinessOf(tx, application, opening);
      const { stage } = application.state;
      const blockers = [...readiness.problems];
      if (!nextStages(stage, opening.state.requiredStages).includes("Offer")) {
        blockers.unshift(`An offer cannot follow ${stage} for ${opening.code}.`);
      }
      if (opening.state.status !== "Open") {
        blockers.push(`Opening ${opening.code} is ${opening.state.status}.`);
      } else if (opening.placesLeft === 0) {
        blockers.push(`Opening ${opening.code} has no places left.`);
      }
      return { applicationId: id, stage, placesLeft: opening.placesLeft, ...readiness, canMakeOffer: blockers.length === 0, blockers };
    });
  }

  stageTimes(id: number): StageTimesDto {
    return this.#uow.read((tx) => {
      const application = applicationWith(tx, id);
      const { stage, appliedAt, closedAt } = application.state;
      return {
        applicationId: id,
        stage,
        stages: stageTimes(movesOf(application), tx.now),
        totalDays: daysFrom(appliedAt, closedAt ?? tx.now),
      };
    });
  }

  #change(actor: string, id: number, change: (tx: Tx, application: Application, opening: Opening) => void): Promise<ApplicationDetailDto> {
    return this.#uow.write(actor, (tx) => {
      const application = applicationWith(tx, id);
      change(tx, application, openingWith(tx, application.state.openingId));
      tx.save();
      return detailDto(tx, application);
    });
  }
}

function contextOf(tx: Tx, note: string | null): MoveContext {
  return { now: tx.now, actor: tx.actor, note };
}

export function movesOf(application: Application): { to: Stage; movedAt: Date }[] {
  return application.moves.map(({ state }) => ({ to: state.to, movedAt: state.movedAt }));
}

function readinessOf(tx: Tx, application: Application, opening: Opening): OfferReadiness {
  const cards = tx.scorecards.ofApplication(application.id).map((card) => card.state);
  return offerReadiness(opening.state, summarizeScores(cards));
}

export function applicationDto(tx: Tx, application: Application): ApplicationDto {
  const { version: _version, ...state } = application.state;
  const opening = openingWith(tx, state.openingId);
  const candidate = candidateWith(tx, state.candidateId);
  const { scorecards, averageScore } = summarizeScores(tx.scorecards.ofApplication(application.id).map((card) => card.state));
  return {
    ...state,
    id: application.id,
    openingCode: opening.code,
    candidateCode: candidate.code,
    candidateName: candidate.state.name,
    daysInStage: state.isActive ? daysFrom(state.stageEnteredAt, tx.now) : null,
    scorecards,
    averageScore,
    nextStages: nextStages(state.stage, opening.state.requiredStages),
  };
}

function detailDto(tx: Tx, application: Application): ApplicationDetailDto {
  return { ...applicationDto(tx, application), moves: application.moves.map((move) => ({ ...move.state })) };
}
