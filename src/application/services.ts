import { ApplicationService } from "./applications/application-service.js";
import { AuditService } from "./audit/audit-service.js";
import { CandidateService } from "./candidates/candidate-service.js";
import { OpeningService } from "./openings/opening-service.js";
import { ReportService } from "./reports/report-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";
import { ScorecardService } from "./scorecards/scorecard-service.js";

export interface Services {
  openings: OpeningService;
  candidates: CandidateService;
  applications: ApplicationService;
  scorecards: ScorecardService;
  reports: ReportService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    openings: new OpeningService(uow),
    candidates: new CandidateService(uow),
    applications: new ApplicationService(uow),
    scorecards: new ScorecardService(uow),
    reports: new ReportService(uow),
    audit: new AuditService(uow),
  };
}
