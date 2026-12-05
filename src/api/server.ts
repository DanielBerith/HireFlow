import type { ApplicationMoved, CandidateHired, OfferMade } from "../domain/applications/application.js";
import type { OpeningFilled } from "../domain/openings/opening.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5105, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "hireflow.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<ApplicationMoved>("ApplicationMoved", (e) =>
  server.log.info(`Application ${e.applicationId} moved from ${e.from} to ${e.to}.`),
);
events.register<OfferMade>("OfferMade", (e) => server.log.info(`Offer made on application ${e.applicationId}.`));
events.register<CandidateHired>("CandidateHired", (e) =>
  server.log.info(`Candidate ${e.candidateId} was hired for opening ${e.openingId} and starts on ${e.startDate}.`),
);
events.register<OpeningFilled>("OpeningFilled", (e) => server.log.info(`Opening ${e.code} is filled: ${e.headcount} hired.`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
