import { z } from "zod";
import { OptionalStages, Stages, type Stage } from "../../domain/applications/pipeline.js";
import { dateOf } from "../../domain/common/dates.js";
import { Criteria } from "../../domain/openings/criteria.js";
import { Opening, OpeningStatuses, type OpeningState } from "../../domain/openings/opening.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, integer, list, number, object, oneOf, pagingShape, parse, query, text } from "../common/validation.js";
import { openingWith, type AppUnitOfWork } from "../repositories.js";

const criteria = list(object({ name: text(Criteria.NameMaxLength), weight: integer(1, Criteria.MaxWeight) }), {
  min: 1,
  max: Criteria.Max,
  minMessage: "Needs at least one criterion.",
  noun: "criteria",
});

const terms = {
  title: text(Opening.TitleMaxLength),
  department: text(Opening.DepartmentMaxLength),
  requiredStages: list(oneOf(OptionalStages), { max: OptionalStages.length, noun: "stages" }).default([...OptionalStages]),
  minScorecards: integer(0, Opening.MaxScorecards).default(2),
  minAverageScore: number({ between: [0, Opening.MaxScore], decimals: 2 }).default(3),
};

const createRequest = object({ code: code(Opening.CodeMaxLength), headcount: integer(1, Opening.MaxHeadcount), criteria, ...terms });

const changeRequest = object(terms);

const criteriaRequest = object({ criteria });

const headcountRequest = object({ headcount: integer(1, Opening.MaxHeadcount) });

const closeRequest = object({ reason: text(Opening.ReasonMaxLength) });

const openingQuery = z.object({
  search: query.text(),
  status: query.oneOf(OpeningStatuses),
  department: query.text(Opening.DepartmentMaxLength),
  ...pagingShape,
});

export interface OpeningDto extends Omit<OpeningState, "version"> {
  placesLeft: number;
}

export interface PipelineDto {
  openingId: number;
  code: string;
  status: OpeningState["status"];
  headcount: number;
  hired: number;
  offersOut: number;
  placesLeft: number;
  /** Applications that are still waiting in a stage. */
  active: number;
  stages: Record<Stage, number>;
}

export interface CloseResult {
  opening: OpeningDto;
  /** The applications that were still waiting, now rejected because the position closed. */
  rejectedApplicationIds: number[];
}

export class OpeningService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<OpeningDto> {
    const filter = parse(openingQuery, input);
    return this.#uow.read((tx) => mapPage(tx.openings.list(filter), openingDto));
  }

  get(id: number): OpeningDto {
    return this.#uow.read((tx) => openingDto(openingWith(tx, id)));
  }

  create(actor: string, input: unknown): Promise<OpeningDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const opening = Opening.create(request.code, request.headcount, request.criteria, request, dateOf(tx.now));
      if (tx.openings.codeTaken(opening.code)) {
        throw new ConflictError(`Opening code ${opening.code} is already in use.`);
      }
      tx.openings.add(opening);
      tx.save();
      return openingDto(opening);
    });
  }

  change(actor: string, id: number, input: unknown): Promise<OpeningDto> {
    const request = parse(changeRequest, input);
    return this.#change(actor, id, (opening) => opening.change(request));
  }

  changeCriteria(actor: string, id: number, input: unknown): Promise<OpeningDto> {
    const request = parse(criteriaRequest, input);
    return this.#uow.write(actor, (tx) => {
      const opening = openingWith(tx, id);
      opening.changeCriteria(request.criteria, tx.scorecards.countForOpening(id));
      return openingDto(opening);
    });
  }

  changeHeadcount(actor: string, id: number, input: unknown): Promise<OpeningDto> {
    const { headcount } = parse(headcountRequest, input);
    return this.#uow.write(actor, (tx) => {
      const opening = openingWith(tx, id);
      opening.changeHeadcount(headcount, tx.now);
      return openingDto(opening);
    });
  }

  hold(actor: string, id: number): Promise<OpeningDto> {
    return this.#change(actor, id, (opening) => opening.hold());
  }

  resume(actor: string, id: number): Promise<OpeningDto> {
    return this.#change(actor, id, (opening) => opening.resume());
  }

  /** Closes the opening and rejects every application still waiting, in one transaction. */
  close(actor: string, id: number, input: unknown): Promise<CloseResult> {
    const { reason } = parse(closeRequest, input);
    return this.#uow.write(actor, (tx) => {
      const opening = openingWith(tx, id);
      opening.close(reason, dateOf(tx.now));
      const waiting = tx.applications.activeOf(id);
      const context = { now: tx.now, actor, note: `Opening closed: ${reason}` };
      for (const application of waiting) {
        application.reject("PositionClosed", opening, context);
      }
      return { opening: openingDto(opening), rejectedApplicationIds: waiting.map((application) => application.id) };
    });
  }

  pipeline(id: number): PipelineDto {
    return this.#uow.read((tx) => {
      const opening = openingWith(tx, id);
      const counts = tx.applications.countByStage(id);
      const stages = Object.fromEntries(Stages.map((stage) => [stage, counts.find((c) => c.stage === stage)?.count ?? 0]));
      const { code, status, headcount, hired, offersOut } = opening.state;
      const active = counts
        .filter((c) => ["Applied", "Screening", "Interview", "Offer"].includes(c.stage))
        .reduce((n, c) => n + c.count, 0);
      return {
        openingId: id,
        code,
        status,
        headcount,
        hired,
        offersOut,
        placesLeft: opening.placesLeft,
        active,
        stages: stages as Record<Stage, number>,
      };
    });
  }

  #change(actor: string, id: number, change: (opening: Opening) => void): Promise<OpeningDto> {
    return this.#uow.write(actor, (tx) => {
      const opening = openingWith(tx, id);
      change(opening);
      return openingDto(opening);
    });
  }
}

export function openingDto(opening: Opening): OpeningDto {
  const { version: _version, ...state } = opening.state;
  return { ...state, id: opening.id, placesLeft: opening.placesLeft };
}
