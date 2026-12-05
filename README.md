# HireFlow

A recruitment pipeline: job openings with a headcount and required stages, candidates, applications that move
through the stages in order, weighted scorecards, offers that need enough good scorecards, and a report of the
time applications spend in each stage.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How the pipeline works

| Part | Rule |
| --- | --- |
| Stages | `Applied`, `Screening`, `Interview`, `Offer`, `Hired`, in that order. `Rejected` and `Withdrawn` can follow any stage before `Hired` |
| Moves | Only forward. A move can jump over `Screening` or `Interview` when the opening does not require it, but never over a required stage. `Offer` is always required before `Hired` |
| One at a time | A candidate has at most one active application per opening. After a rejection or a withdrawal they can apply again; after a hire they can't |
| Scorecards | One per interviewer and application, written before the offer. Each criterion of the opening is scored from 1 to 5, and the weighted score is the scores weighed by the criteria. The criteria are fixed after the first scorecard |
| Offer | Needs the opening's minimum number of scorecards (2 by default), an average weighted score of at least its minimum (3 by default), and no scorecard that says `StrongNo` |
| Headcount | Hires and open offers together never exceed the headcount, so there are no more offers once it is filled. The last hire fills the opening |
| Rejection | Needs a reason; the reason `Other` also needs a note. Rejecting or withdrawing an application at `Offer` frees its place |
| Opening status | `Open`, `OnHold`, `Filled` and `Closed`. On hold, an opening takes no applications and makes no offers. Closing needs a reason, is refused while offers are out, and rejects every application that is still waiting |

## What is built

- **Openings** with a code, title, department, headcount, required stages, weighted criteria and the offer rules. The
  headcount can grow, which reopens a filled opening, or shrink down to the hires and offers out.
- **Candidates** with a code, name and a unique email address, and the applications of each.
- **Applications** that move stage by stage, with every move kept: from, to, when, by whom and a note. A list of the
  stages each application can move to next, and a check that explains why an offer can or can't be made yet.
- **Scorecards** with a score per criterion, a recommendation (`StrongYes`, `Yes`, `No`, `StrongNo`) and a comment.
  They can be revised until the offer.
- **Pipeline** per opening: how many applications are in each stage, the hires, the offers out and the places left.
- **Reports**: the days applications spend in each stage (count, average, median, maximum, and how many are there
  now) with the time to hire, overall or per opening, by opening, department and period of application; and
  rejections by reason.
- **One writer at a time**: every write runs in one SQLite transaction that takes the write lock before it reads, so
  two offers can't take the same last place. Saving a stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Opening`, `Candidate`, `Application`, `StageMove` and `Scorecard`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `ApplicationMoved`, with the stage before and after, for every move including rejections and withdrawals;
  - `OfferMade`, with the average score;
  - `CandidateHired`, with the start date;
  - `OpeningFilled`, when the last place of an opening is taken.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: 60 days of hiring for four openings, one in each status, and fourteen candidates: applications in every stage,
  a stage skipped that the opening does not require, three rejection reasons, a withdrawal, a candidate who applied
  again after a rejection, and an application that is not ready for an offer.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Interview scheduling
- Email templates
- CV upload
- Referrals
- Offer letters
- Job board posting

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and stage moves.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5105`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `hireflow.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5105` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `hireflow.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: opening 1 (`ENG-01`) has every place taken by a hire and an
offer, application 11 is at `Interview` with one of its two scorecards, and application 13 is at `Screening`.

```bash
START=$(node -p "new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)")

# The openings, the pipeline of one, and the applications that wait longest
curl http://localhost:5105/api/openings
curl http://localhost:5105/api/openings/1/pipeline
curl "http://localhost:5105/api/applications?isActive=true&minDaysInStage=7"

# Why application 11 can't get an offer yet: a scorecard short, and no place left
curl http://localhost:5105/api/applications/11/offer-check

# A second scorecard, and one more place
curl -X POST http://localhost:5105/api/applications/11/scorecards -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"interviewer":"interviewer2","recommendation":"Yes","scores":[{"criterion":"Technical skills","score":4},{"criterion":"Communication","score":4},{"criterion":"Teamwork","score":4}]}'
curl -X PUT http://localhost:5105/api/openings/1/headcount -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"headcount":3}'

# The offer, and the hire
curl -X POST http://localhost:5105/api/applications/11/move -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"stage":"Offer"}'
curl -X POST http://localhost:5105/api/applications/11/move -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"stage":"Hired","startDate":"'$START'"}'

# Skipping a required stage is refused; rejecting needs a reason
curl -X POST http://localhost:5105/api/applications/13/move -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"stage":"Offer"}'
curl -X POST http://localhost:5105/api/applications/13/reject -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"reason":"NotQualified"}'

# A new candidate applies
curl -X POST http://localhost:5105/api/candidates -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"C-015","name":"Candidate 015","email":"candidate15@example.com"}'
curl -X POST http://localhost:5105/api/applications -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"openingId":1,"candidateId":15}'

# Time in stage, by opening, and the reasons for rejections
curl http://localhost:5105/api/reports/time-in-stage
curl "http://localhost:5105/api/reports/time-in-stage/openings?department=Engineering"
curl http://localhost:5105/api/reports/rejections
curl http://localhost:5105/api/applications/11/stage-times
curl "http://localhost:5105/api/audit?entityType=Application&entityId=11"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET, POST | `/api/openings` | List openings (`search`, `status`, `department`), or add one |
| GET, PUT | `/api/openings/{id}` | Read an opening, or change its terms and required stages |
| PUT | `/api/openings/{id}/criteria` | Change the criteria, until the first scorecard |
| PUT | `/api/openings/{id}/headcount` | Change the headcount |
| POST | `/api/openings/{id}/hold`, `/api/openings/{id}/resume` | Put an opening on hold, or open it again |
| POST | `/api/openings/{id}/close` | Close an opening with a reason, rejecting what still waits |
| GET | `/api/openings/{id}/pipeline` | Applications per stage, hires, offers out and places left |
| GET, POST | `/api/candidates` | List candidates (`search`), or add one |
| GET, PUT | `/api/candidates/{id}` | Read a candidate with their applications, or change them |
| GET, POST | `/api/applications` | List applications (`openingId`, `candidateId`, `stage`, `isActive`, `search`, `appliedFrom`, `appliedTo`, `minDaysInStage`), or apply |
| GET | `/api/applications/{id}` | Read an application with its moves |
| POST | `/api/applications/{id}/move` | Move to `Screening`, `Interview`, `Offer` or `Hired` (with a `startDate`) |
| POST | `/api/applications/{id}/reject` | Reject with a reason and a note |
| POST | `/api/applications/{id}/withdraw` | Withdraw, also when the candidate declines an offer |
| GET | `/api/applications/{id}/offer-check` | What stands in the way of an offer |
| GET | `/api/applications/{id}/stage-times` | Days spent in each stage |
| GET, POST | `/api/applications/{id}/scorecards` | The scorecards of an application, or add one |
| GET | `/api/scorecards` | List scorecards (`applicationId`, `openingId`, `interviewer`, `recommendation`) |
| GET, PUT | `/api/scorecards/{id}` | Read a scorecard, or revise it before the offer |
| GET | `/api/reports/time-in-stage` | Time in each stage and time to hire (`openingId`, `department`, `from`, `to`) |
| GET | `/api/reports/time-in-stage/openings` | The same per opening, a page at a time |
| GET | `/api/reports/rejections` | Rejections by reason, and withdrawals |
| GET | `/api/audit` | The audit trail (`entityType`, `entityId`, `action`, `actor`, `from`, `to`) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `required_stage_skipped`, `offer_not_ready`, `no_places_left`, `headcount_filled` or `criteria_locked`.

## Project layout

```
src/
  domain/          Openings, candidates, applications and the pipeline rules, scorecards and scoring, stage times
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
