import { addYears, dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { Opening } from "../openings/opening.js";
import { ensureOfferReady, type OfferReadiness } from "../scorecards/scoring.js";
import { ensureCanLeave, ensureCanMove, isWaiting, type Stage } from "./pipeline.js";

export const RejectionReasons = [
  "NotQualified",
  "NotEnoughExperience",
  "FailedAssessment",
  "SalaryMismatch",
  "PositionClosed",
  "Other",
] as const;
export type RejectionReason = (typeof RejectionReasons)[number];

export interface StageMoveState {
  from: Stage | null;
  to: Stage;
  movedAt: Date;
  actor: string;
  note: string | null;
}

export class StageMove extends Entity {
  readonly state: Readonly<StageMoveState>;

  constructor(id: number, state: StageMoveState) {
    super(id);
    this.state = { ...state };
  }
}

export interface ApplicationState {
  id: number;
  version: number;
  openingId: number;
  candidateId: number;
  stage: Stage;
  /** Waiting in a stage; false once hired, rejected or withdrawn. */
  isActive: boolean;
  appliedAt: Date;
  stageEnteredAt: Date;
  rejectionReason: RejectionReason | null;
  closeNote: string | null;
  startDate: DateOnly | null;
  closedAt: Date | null;
}

interface ApplicationEvent extends DomainEvent {
  readonly applicationId: number;
  readonly openingId: number;
  readonly candidateId: number;
}

export interface ApplicationMoved extends ApplicationEvent {
  readonly type: "ApplicationMoved";
  readonly from: Stage;
  readonly to: Stage;
}

export interface OfferMade extends ApplicationEvent {
  readonly type: "OfferMade";
  readonly averageScore: number | null;
}

export interface CandidateHired extends ApplicationEvent {
  readonly type: "CandidateHired";
  readonly startDate: DateOnly;
}

/** Who moved an application, when, and why. */
export interface MoveContext {
  now: Date;
  actor: string;
  note: string | null;
}

export class Application extends AggregateRoot {
  static readonly NoteMaxLength = 500;

  readonly state: Readonly<ApplicationState>;
  readonly #state: ApplicationState;
  readonly #moves: StageMove[];

  private constructor(state: ApplicationState, moves: readonly StageMove[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#moves = [...moves];
  }

  static create(opening: Opening, candidateId: number, context: MoveContext): Application {
    opening.ensureAcceptsApplications();
    const { now, actor } = context;
    const application = new Application(
      {
        id: 0,
        version: 0,
        openingId: opening.id,
        candidateId,
        stage: "Applied",
        isActive: true,
        appliedAt: now,
        stageEnteredAt: now,
        rejectionReason: null,
        closeNote: null,
        startDate: null,
        closedAt: null,
      },
      [],
    );
    application.#moves.push(new StageMove(0, { from: null, to: "Applied", movedAt: now, actor, note: checkedNote(context.note) }));
    return application;
  }

  static restore(state: ApplicationState, moves: readonly StageMove[]): Application {
    return new Application(state, moves);
  }

  get moves(): readonly StageMove[] {
    return this.#moves;
  }

  /** Moves to Screening or Interview. */
  advance(to: "Screening" | "Interview", opening: Opening, context: MoveContext): void {
    this.#ensureOf(opening);
    ensureCanMove(this.#state.stage, to, opening.state.requiredStages);
    this.#move(to, context);
  }

  makeOffer(opening: Opening, readiness: OfferReadiness, context: MoveContext): void {
    this.#ensureOf(opening);
    ensureCanMove(this.#state.stage, "Offer", opening.state.requiredStages);
    ensureOfferReady(readiness);
    opening.reserveOffer();
    this.#move("Offer", context);
    const averageScore = readiness.averageScore;
    this.raise((): OfferMade => ({ type: "OfferMade", occurredAt: context.now, ...this.#keys, averageScore }));
  }

  /** The candidate accepted the offer and starts on <startDate>. */
  hire(opening: Opening, startDate: DateOnly, context: MoveContext): void {
    this.#ensureOf(opening);
    ensureCanMove(this.#state.stage, "Hired", opening.state.requiredStages);
    const today = dateOf(context.now);
    if (startDate < today || startDate > addYears(today, 1)) {
      throw new BusinessRuleError("invalid_start_date", "The start date is today or within a year.");
    }
    opening.recordHire(context.now);
    this.#move("Hired", context);
    Object.assign(this.#state, { startDate, closedAt: context.now });
    this.raise((): CandidateHired => ({ type: "CandidateHired", occurredAt: context.now, ...this.#keys, startDate }));
  }

  /** A rejection always has a reason; Other needs a note that says which. */
  reject(reason: RejectionReason, opening: Opening, context: MoveContext): void {
    this.#ensureOf(opening);
    ensureCanLeave(this.#state.stage, "Rejected");
    const note = checkedNote(context.note);
    if (reason === "Other" && note === null) {
      throw new BusinessRuleError("note_required", "A rejection for another reason needs a note that explains it.");
    }
    this.#close("Rejected", opening, { ...context, note });
    this.#state.rejectionReason = reason;
  }

  /** The candidate stepped back, also by declining an offer. */
  withdraw(opening: Opening, context: MoveContext): void {
    this.#ensureOf(opening);
    ensureCanLeave(this.#state.stage, "Withdrawn");
    this.#close("Withdrawn", opening, context);
  }

  #close(to: "Rejected" | "Withdrawn", opening: Opening, context: MoveContext): void {
    if (this.#state.stage === "Offer") {
      opening.releaseOffer();
    }
    this.#move(to, context);
    Object.assign(this.#state, { closedAt: context.now, closeNote: checkedNote(context.note) });
  }

  #move(to: Stage, { now, actor, note }: MoveContext): void {
    const from = this.#state.stage;
    if (now < this.#state.stageEnteredAt) {
      throw new BusinessRuleError("move_in_past", `The application entered ${from} at ${this.#state.stageEnteredAt.toISOString()}.`);
    }
    this.#moves.push(new StageMove(0, { from, to, movedAt: now, actor, note: checkedNote(note) }));
    Object.assign(this.#state, { stage: to, stageEnteredAt: now, isActive: isWaiting(to) });
    this.raise((): ApplicationMoved => ({ type: "ApplicationMoved", occurredAt: now, ...this.#keys, from, to }));
  }

  get #keys(): { applicationId: number; openingId: number; candidateId: number } {
    return { applicationId: this.id, openingId: this.#state.openingId, candidateId: this.#state.candidateId };
  }

  #ensureOf(opening: Opening): void {
    if (opening.id !== this.#state.openingId) {
      throw new Error(`Application ${this.id} belongs to opening ${this.#state.openingId}, not ${opening.id}.`);
    }
  }
}

function checkedNote(note: string | null): string | null {
  return Guard.optionalText(note, "Note", Application.NoteMaxLength);
}
