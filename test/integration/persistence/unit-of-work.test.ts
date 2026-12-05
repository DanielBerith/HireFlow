import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Application } from "../../../src/domain/applications/application.js";
import { Candidate } from "../../../src/domain/candidates/candidate.js";
import { Opening } from "../../../src/domain/openings/opening.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { opening, TwoCriteria } from "../../unit/support/test-data.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

const context = { now: StartTime, actor: "user1", note: null };

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("ApplicationMoved", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => {
      tx.openings.add(Opening.create("ENG-01", 2, TwoCriteria, opening().state, "2026-03-02"));
      tx.candidates.add(Candidate.create("C-001", { name: "Candidate 001", email: "candidate1@example.com" }, "2026-03-02"));
    });
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);

  it("undoes everything when the work fails, and announces nothing", async () => {
    const work = uow.write("user1", (tx) => {
      const added = tx.applications.add(Application.create(found(tx.openings.get(1), "Opening", 1), 1, context));
      tx.save();
      added.advance("Screening", found(tx.openings.get(1), "Opening", 1), context);
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect([uow.read((tx) => tx.applications.list({}).totalCount), audits(), recorder.events]).toEqual([0, 2, []]);
  });

  it("refuses a second active application at the database too", async () => {
    const apply = () =>
      uow.write("user1", (tx) => void tx.applications.add(Application.create(found(tx.openings.get(1), "Opening", 1), 1, context)));
    await apply();
    await expect(apply()).rejects.toThrow("A record with the same key already exists.");
  });

  it("refuses a record that points nowhere", async () => {
    const work = uow.write("user1", (tx) => void tx.applications.add(Application.create(opening({ id: 99 }), 1, context)));
    await expect(work).rejects.toThrow();
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const loaded = found(tx.candidates.get(1), "Candidate", 1);
      database.db.run(sql`update candidates set version = version + 1 where id = 1`);
      loaded.change({ name: "Candidate 01", email: "candidate1@example.com" });
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.candidates.get(1)?.state.name)).toBe("Candidate 001");
  });

  it("writes nothing for a record that did not change, also with lists in it", async () => {
    await uow.write("user1", (tx) => {
      const loaded = found(tx.openings.get(1), "Opening", 1);
      loaded.change({ ...loaded.state });
      loaded.changeCriteria(TwoCriteria, 0);
    });
    expect([audits(), uow.read((tx) => tx.openings.get(1)?.version)]).toEqual([2, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.openings.get(1)).toBe(tx.openings.list({}).items[0]));
  });
});
