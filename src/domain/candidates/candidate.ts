import type { DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { Guard } from "../common/guard.js";

export interface CandidateDetails {
  name: string;
  email: string;
}

export interface CandidateState extends CandidateDetails {
  id: number;
  version: number;
  code: string;
  addedOn: DateOnly;
}

export class Candidate extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly EmailMaxLength = 200;

  readonly state: Readonly<CandidateState>;
  readonly #state: CandidateState;

  private constructor(state: CandidateState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, details: CandidateDetails, today: DateOnly): Candidate {
    return new Candidate({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Candidate.CodeMaxLength),
      ...checked(details),
      addedOn: today,
    });
  }

  static restore(state: CandidateState): Candidate {
    return new Candidate(state);
  }

  get code(): string {
    return this.#state.code;
  }

  change(details: CandidateDetails): void {
    Object.assign(this.#state, checked(details));
  }
}

function checked({ name, email }: CandidateDetails): CandidateDetails {
  return {
    name: Guard.text(name, "Name", Candidate.NameMaxLength),
    email: Guard.text(email, "Email", Candidate.EmailMaxLength).toLowerCase(),
  };
}
