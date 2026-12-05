import { z } from "zod";
import { RejectionReasons, type Application, type RejectionReason } from "../../domain/applications/application.js";
import type { DateOnly } from "../../domain/common/dates.js";
import { round } from "../../domain/common/numbers.js";
import { Opening } from "../../domain/openings/opening.js";
import { stageStats, timeToHire, type StageStats, type TimeToHire } from "../../domain/reports/stage-times.js";
import { movesOf } from "../applications/application-service.js";
import { mapPage, pageOf, type Paged } from "../common/paging.js";
import { checkDateRange, pagingShape, parse, query } from "../common/validation.js";
import type { AppUnitOfWork, ReportFilter, Tx } from "../repositories.js";

const filterShape = {
  openingId: query.id(),
  department: query.text(Opening.DepartmentMaxLength),
  from: query.date(),
  to: query.date(),
};

const reportQuery = z.object(filterShape).superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

const perOpeningQuery = z
  .object({ ...filterShape, ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface TimeInStageDto {
  from: DateOnly | null;
  to: DateOnly | null;
  applications: number;
  stages: StageStats[];
  timeToHire: TimeToHire;
}

export interface OpeningTimeInStageDto {
  openingId: number;
  openingCode: string;
  title: string;
  applications: number;
  stages: StageStats[];
  timeToHire: TimeToHire;
}

export interface RejectionCount {
  reason: RejectionReason;
  count: number;
  /** The share of all rejections, from 0 to 1. */
  share: number;
}

export interface RejectionReportDto {
  rejected: number;
  withdrawn: number;
  reasons: RejectionCount[];
}

/** Applications are counted in the period they applied in. */
export class ReportService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  timeInStage(input: unknown): TimeInStageDto {
    const filter = parse(reportQuery, input);
    return this.#uow.read((tx) => ({
      from: filter.from ?? null,
      to: filter.to ?? null,
      ...summary(tx, tx.applications.matching(filter)),
    }));
  }

  timeInStageByOpening(input: unknown): Paged<OpeningTimeInStageDto> {
    const { openingId, department, from, to, page, pageSize } = parse(perOpeningQuery, input);
    return this.#uow.read((tx) => {
      const one = openingId === undefined ? undefined : tx.openings.get(openingId);
      const openings =
        openingId === undefined ? tx.openings.list({ department, page, pageSize }) : pageOf(one ? [one] : [], { page, pageSize });
      return mapPage(openings, (opening) => {
        const filter: ReportFilter = { openingId: opening.id, from, to };
        const { code: openingCode, title } = opening.state;
        return { openingId: opening.id, openingCode, title, ...summary(tx, tx.applications.matching(filter)) };
      });
    });
  }

  rejections(input: unknown): RejectionReportDto {
    const filter = parse(reportQuery, input);
    return this.#uow.read((tx) => {
      const all = tx.applications.matching(filter);
      const rejected = all.filter((application) => application.state.stage === "Rejected");
      const reasons = RejectionReasons.map((reason) => {
        const count = rejected.filter((application) => application.state.rejectionReason === reason).length;
        return { reason, count, share: rejected.length === 0 ? 0 : round(count / rejected.length, 4) };
      });
      return {
        rejected: rejected.length,
        withdrawn: all.filter((application) => application.state.stage === "Withdrawn").length,
        reasons: reasons.filter((one) => one.count > 0),
      };
    });
  }
}

function summary(tx: Tx, applications: readonly Application[]): { applications: number; stages: StageStats[]; timeToHire: TimeToHire } {
  const hires = applications
    .filter((application) => application.state.stage === "Hired")
    .map(({ state }) => ({ appliedAt: state.appliedAt, hiredAt: state.closedAt ?? state.stageEnteredAt }));
  return {
    applications: applications.length,
    stages: stageStats(applications.map(movesOf), tx.now),
    timeToHire: timeToHire(hires),
  };
}
