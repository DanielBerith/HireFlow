import { OptionalStages, type OptionalStage } from "../applications/pipeline.js";
import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";
import { checkedCriteria, type Criterion } from "./criteria.js";

export const OpeningStatuses = ["Open", "OnHold", "Filled", "Closed"] as const;
export type OpeningStatus = (typeof OpeningStatuses)[number];

export interface OpeningTerms {
  title: string;
  department: string;
  requiredStages: OptionalStage[];
  /** How many scorecards an application needs before an offer. */
  minScorecards: number;
  /** The lowest average weighted score that still allows an offer. */
  minAverageScore: number;
}

export interface OpeningState extends OpeningTerms {
  id: number;
  version: number;
  code: string;
  headcount: number;
  criteria: Criterion[];
  status: OpeningStatus;
  hired: number;
  /** Offers made and not yet accepted, declined or taken back. */
  offersOut: number;
  openedOn: DateOnly;
  filledOn: DateOnly | null;
  closedOn: DateOnly | null;
  closeReason: string | null;
}

export interface OpeningFilled extends DomainEvent {
  readonly type: "OpeningFilled";
  readonly openingId: number;
  readonly code: string;
  readonly headcount: number;
}

export class Opening extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly TitleMaxLength = 100;
  static readonly DepartmentMaxLength = 60;
  static readonly ReasonMaxLength = 300;
  static readonly MaxHeadcount = 100;
  static readonly MaxScorecards = 10;
  static readonly MaxScore = 5;
  static readonly Transitions = new StatusTransitions<OpeningStatus>("Opening")
    .allow("Open", "OnHold", "Filled", "Closed")
    .allow("OnHold", "Open", "Filled", "Closed")
    .allow("Filled", "Open", "Closed");

  readonly state: Readonly<OpeningState>;
  readonly #state: OpeningState;

  private constructor(state: OpeningState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, headcount: number, criteria: readonly Criterion[], terms: OpeningTerms, today: DateOnly): Opening {
    return new Opening({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Opening.CodeMaxLength),
      headcount: checkedHeadcount(headcount),
      criteria: checkedCriteria(criteria),
      ...checked(terms),
      status: "Open",
      hired: 0,
      offersOut: 0,
      openedOn: today,
      filledOn: null,
      closedOn: null,
      closeReason: null,
    });
  }

  static restore(state: OpeningState): Opening {
    return new Opening(state);
  }

  get code(): string {
    return this.#state.code;
  }

  /** Places that are neither filled nor promised in an offer. */
  get placesLeft(): number {
    const { headcount, hired, offersOut } = this.#state;
    return Math.max(0, headcount - hired - offersOut);
  }

  change(terms: OpeningTerms): void {
    this.#ensureNotClosed();
    Object.assign(this.#state, checked(terms));
  }

  /** Scorecards are weighed by the criteria they were written for, so these are fixed after the first one. */
  changeCriteria(criteria: readonly Criterion[], scorecards: number): void {
    this.#ensureNotClosed();
    if (scorecards > 0) {
      throw new BusinessRuleError("criteria_locked", `The criteria of ${this.code} are fixed: ${scorecards} scorecards use them.`);
    }
    this.#state.criteria = checkedCriteria(criteria);
  }

  changeHeadcount(headcount: number, now: Date): void {
    this.#ensureNotClosed();
    const { hired, offersOut } = this.#state;
    const wanted = checkedHeadcount(headcount);
    if (wanted < hired + offersOut) {
      throw new BusinessRuleError(
        "headcount_too_low",
        `The headcount cannot be below ${hired + offersOut}: ${hired} hired and ${offersOut} offers out.`,
      );
    }
    this.#state.headcount = wanted;
    if (this.#state.status === "Filled" && wanted > hired) {
      this.#moveTo("Open");
      this.#state.filledOn = null;
    } else if (this.#state.status !== "Filled" && wanted === hired) {
      this.#fill(now);
    }
  }

  hold(): void {
    this.#moveTo("OnHold");
  }

  resume(): void {
    if (this.#state.status !== "OnHold") {
      throw new BusinessRuleError("not_on_hold", `Opening ${this.code} is ${this.#state.status}, not on hold.`);
    }
    this.#moveTo("Open");
  }

  close(reason: string, today: DateOnly): void {
    const closeReason = Guard.text(reason, "Reason", Opening.ReasonMaxLength);
    Opening.Transitions.ensureCanTransition(this.#state.status, "Closed");
    if (this.#state.offersOut > 0) {
      throw new BusinessRuleError("offers_outstanding", `Opening ${this.code} has ${this.#state.offersOut} offers out; settle them first.`);
    }
    this.#moveTo("Closed");
    Object.assign(this.#state, { closedOn: today, closeReason });
  }

  ensureAcceptsApplications(): void {
    this.#ensureOpen("take applications");
  }

  /** Holds a place for an offer. Hires and open offers never add up to more than the headcount. */
  reserveOffer(): void {
    this.#ensureOpen("make offers");
    const { headcount, hired, offersOut } = this.#state;
    if (this.placesLeft === 0) {
      throw new BusinessRuleError(
        "no_places_left",
        `All ${headcount} places of ${this.code} are taken: ${hired} hired and ${offersOut} offers out.`,
      );
    }
    this.#state.offersOut++;
  }

  releaseOffer(): void {
    this.#state.offersOut = Math.max(0, this.#state.offersOut - 1);
  }

  /** An accepted offer becomes a hire. The last hire fills the opening. */
  recordHire(now: Date): void {
    if (this.#state.offersOut === 0) {
      throw new BusinessRuleError("no_offer_out", `Opening ${this.code} has no offer out to accept.`);
    }
    this.#state.offersOut--;
    this.#state.hired++;
    if (this.#state.hired === this.#state.headcount) {
      this.#fill(now);
    }
  }

  #fill(now: Date): void {
    this.#moveTo("Filled");
    this.#state.filledOn = dateOf(now);
    const { code, headcount } = this.#state;
    this.raise((): OpeningFilled => ({ type: "OpeningFilled", occurredAt: now, openingId: this.id, code, headcount }));
  }

  #ensureOpen(action: string): void {
    const { status } = this.#state;
    if (status !== "Open") {
      const code = status === "Filled" ? "headcount_filled" : status === "OnHold" ? "opening_on_hold" : "opening_closed";
      const word = status === "OnHold" ? "on hold" : status.toLowerCase();
      throw new BusinessRuleError(code, `Opening ${this.code} is ${word}, so it cannot ${action}.`);
    }
  }

  #ensureNotClosed(): void {
    if (this.#state.status === "Closed") {
      throw new BusinessRuleError("opening_closed", `Opening ${this.code} is closed.`);
    }
  }

  #moveTo(status: OpeningStatus): void {
    Opening.Transitions.ensureCanTransition(this.#state.status, status);
    this.#state.status = status;
  }
}

function checkedHeadcount(headcount: number): number {
  if (!Number.isInteger(headcount)) {
    throw new BusinessRuleError("out_of_range", "Headcount must be a whole number.");
  }
  return Guard.range(headcount, "Headcount", 1, Opening.MaxHeadcount);
}

function checked({ title, department, requiredStages, minScorecards, minAverageScore }: OpeningTerms): OpeningTerms {
  if (new Set(requiredStages).size !== requiredStages.length) {
    throw new BusinessRuleError("duplicate_stage", "A required stage appears twice.");
  }
  return {
    title: Guard.text(title, "Title", Opening.TitleMaxLength),
    department: Guard.text(department, "Department", Opening.DepartmentMaxLength),
    requiredStages: OptionalStages.filter((stage) => requiredStages.includes(stage)),
    minScorecards: Guard.range(minScorecards, "Minimum scorecards", 0, Opening.MaxScorecards),
    minAverageScore: Guard.range(minAverageScore, "Minimum average score", 0, Opening.MaxScore),
  };
}
