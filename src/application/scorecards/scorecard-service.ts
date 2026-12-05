import { z } from "zod";
import { Criteria } from "../../domain/openings/criteria.js";
import { Recommendations, Scores } from "../../domain/scorecards/scoring.js";
import { Scorecard, type ScorecardState } from "../../domain/scorecards/scorecard.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { integer, list, object, oneOf, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { applicationWith, found, openingWith, type AppUnitOfWork } from "../repositories.js";

const scores = list(object({ criterion: text(Criteria.NameMaxLength), score: integer(Scores.Min, Scores.Max) }), {
  min: 1,
  max: Criteria.Max,
  minMessage: "Needs a score for every criterion.",
  noun: "scores",
});

const content = { scores, recommendation: oneOf(Recommendations), comment: optionalText(Scorecard.CommentMaxLength) };

const submitRequest = object({ interviewer: text(Scorecard.InterviewerMaxLength), ...content });

const reviseRequest = object(content);

const scorecardQuery = z.object({
  applicationId: query.id(),
  openingId: query.id(),
  interviewer: query.text(Scorecard.InterviewerMaxLength),
  recommendation: query.oneOf(Recommendations),
  ...pagingShape,
});

export type ScorecardDto = Omit<ScorecardState, "version">;

export class ScorecardService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ScorecardDto> {
    const filter = parse(scorecardQuery, input);
    return this.#uow.read((tx) => mapPage(tx.scorecards.list(filter), scorecardDto));
  }

  get(id: number): ScorecardDto {
    return this.#uow.read((tx) => scorecardDto(found(tx.scorecards.get(id), "Scorecard", id)));
  }

  submit(actor: string, applicationId: number, input: unknown): Promise<ScorecardDto> {
    const { interviewer, ...request } = parse(submitRequest, input);
    return this.#uow.write(actor, (tx) => {
      const application = applicationWith(tx, applicationId);
      const opening = openingWith(tx, application.state.openingId);
      const scorecard = Scorecard.submit(application, opening, interviewer, request, tx.now);
      if (tx.scorecards.byInterviewer(applicationId, scorecard.state.interviewer)) {
        throw new ConflictError(
          `${scorecard.state.interviewer} already scored application ${applicationId}; revise that scorecard instead.`,
        );
      }
      tx.scorecards.add(scorecard);
      tx.save();
      return scorecardDto(scorecard);
    });
  }

  revise(actor: string, id: number, input: unknown): Promise<ScorecardDto> {
    const request = parse(reviseRequest, input);
    return this.#uow.write(actor, (tx) => {
      const scorecard = found(tx.scorecards.get(id), "Scorecard", id);
      const application = applicationWith(tx, scorecard.state.applicationId);
      scorecard.revise(application, openingWith(tx, application.state.openingId), request, tx.now);
      return scorecardDto(scorecard);
    });
  }
}

function scorecardDto(scorecard: Scorecard): ScorecardDto {
  const { version: _version, ...state } = scorecard.state;
  return { ...state, id: scorecard.id, scores: state.scores.map((score) => ({ ...score })) };
}
