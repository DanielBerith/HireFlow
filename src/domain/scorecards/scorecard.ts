import type { Application } from "../applications/application.js";
import { acceptsScorecards } from "../applications/pipeline.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { Opening } from "../openings/opening.js";
import { checkedScores, weightedScore, type CriterionScore, type Recommendation } from "./scoring.js";

export interface ScorecardInput {
  scores: CriterionScore[];
  recommendation: Recommendation;
  comment: string | null;
}

export interface ScorecardState extends ScorecardInput {
  id: number;
  version: number;
  applicationId: number;
  openingId: number;
  interviewer: string;
  weightedScore: number;
  submittedAt: Date;
  revisedAt: Date | null;
}

export class Scorecard extends AggregateRoot {
  static readonly InterviewerMaxLength = 60;
  static readonly CommentMaxLength = 1000;

  readonly state: Readonly<ScorecardState>;
  readonly #state: ScorecardState;

  private constructor(state: ScorecardState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  /** One interviewer writes one scorecard per application, against the criteria of its opening. */
  static submit(application: Application, opening: Opening, interviewer: string, input: ScorecardInput, now: Date): Scorecard {
    ensureOpenFor(application);
    return new Scorecard({
      id: 0,
      version: 0,
      applicationId: application.id,
      openingId: opening.id,
      interviewer: Guard.text(interviewer, "Interviewer", Scorecard.InterviewerMaxLength).toLowerCase(),
      ...scored(opening, input),
      submittedAt: now,
      revisedAt: null,
    });
  }

  static restore(state: ScorecardState): Scorecard {
    return new Scorecard(state);
  }

  revise(application: Application, opening: Opening, input: ScorecardInput, now: Date): void {
    ensureOpenFor(application);
    Object.assign(this.#state, scored(opening, input), { revisedAt: now });
  }
}

function ensureOpenFor(application: Application): void {
  const { stage, isActive } = application.state;
  if (!isActive || !acceptsScorecards(stage)) {
    throw new BusinessRuleError("scoring_closed", `The application is at ${stage}; scorecards are written before an offer.`);
  }
}

function scored(opening: Opening, { scores, recommendation, comment }: ScorecardInput) {
  const criteria = opening.state.criteria;
  const checked = checkedScores(criteria, scores);
  return {
    scores: checked,
    recommendation,
    comment: Guard.optionalText(comment, "Comment", Scorecard.CommentMaxLength),
    weightedScore: weightedScore(criteria, checked),
  };
}
