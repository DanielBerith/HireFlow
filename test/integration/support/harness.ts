import { buildApp, type App } from "../../../src/api/app.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, type ApiResponse } from "./client.js";

export const StartTime = new Date("2026-03-02T09:00:00Z");
export const EventTypes = ["ApplicationMoved", "OfferMade", "CandidateHired", "OpeningFilled"] as const;

/**
 * Ids of the test data: opening 1 (ENG-01) needs Screening and Interview, two scorecards and an average of 3.5, and has
 * two places; opening 2 (SUP-01) has one place and requires no stage and no scorecard. Candidates 1 to 4.
 */
export const [Engineering, Support] = [1, 2];

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: HiringApi;
  events: EventRecorder;
  /** Moves the clock on by <hours>. */
  later(hours: number): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  } else {
    const { openings, candidates } = app.services;
    await openings.create("setup", {
      code: "ENG-01",
      title: "Backend Developer",
      department: "Engineering",
      headcount: 2,
      requiredStages: ["Screening", "Interview"],
      minScorecards: 2,
      minAverageScore: 3.5,
      criteria: [
        { name: "Skills", weight: 60 },
        { name: "Communication", weight: 40 },
      ],
    });
    await openings.create("setup", {
      code: "SUP-01",
      title: "Support Specialist",
      department: "Customer Support",
      headcount: 1,
      requiredStages: [],
      minScorecards: 0,
      minAverageScore: 3,
      criteria: [{ name: "Service", weight: 1 }],
    });
    for (const number of [1, 2, 3, 4]) {
      await candidates.create("setup", { code: `C-00${number}`, name: `Candidate 00${number}`, email: `candidate${number}@example.com` });
    }
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const later = (hours: number) => clock.set(new Date(clock.now().getTime() + hours * 3_600_000));
  return { app, clock, client, api: new HiringApi(client), events, later, close: () => app.server.close() };
}

/** Shortcuts for applications over HTTP. */
export class HiringApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  async apply(openingId: number, candidateId: number): Promise<any> {
    return created(await this.client.post("/api/applications", { openingId, candidateId }));
  }

  move(id: number, stage: string, extra: object = {}): Promise<ApiResponse> {
    return this.client.post(`/api/applications/${id}/move`, { stage, ...extra });
  }

  async moveOk(id: number, ...stages: string[]): Promise<any> {
    let last: any;
    for (const stage of stages) {
      last = ok(await this.move(id, stage, stage === "Hired" ? { startDate: "2026-04-01" } : {}));
    }
    return last;
  }

  score(id: number, interviewer: string, scores: Record<string, number>, recommendation = "Yes"): Promise<ApiResponse> {
    const list = Object.entries(scores).map(([criterion, score]) => ({ criterion, score }));
    return this.client.post(`/api/applications/${id}/scorecards`, { interviewer, scores: list, recommendation });
  }

  /** Takes an application of ENG-01 to an offer, with two scorecards that average 4. */
  async offer(id: number): Promise<any> {
    await this.moveOk(id, "Screening", "Interview");
    created(await this.score(id, "interviewer1", { Skills: 4, Communication: 4 }));
    created(await this.score(id, "interviewer2", { Skills: 4, Communication: 4 }));
    return this.moveOk(id, "Offer");
  }

  async application(id: number): Promise<any> {
    return this.client.getOk(`/api/applications/${id}`);
  }

  async opening(id: number): Promise<any> {
    return this.client.getOk(`/api/openings/${id}`);
  }
}
