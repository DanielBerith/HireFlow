import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function openingRoutes(app: FastifyInstance, { openings }: Services): void {
  const base = "/api/openings";
  const one = `${base}/:id`;
  app.get(base, async (request) => openings.list(request.query));
  app.get(one, async (request) => openings.get(idParam(request)));
  app.get(`${one}/pipeline`, async (request) => openings.pipeline(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await openings.create(actorOf(request), request.body)));
  app.put(one, async (request) => openings.change(actorOf(request), idParam(request), request.body));
  app.put(`${one}/criteria`, async (request) => openings.changeCriteria(actorOf(request), idParam(request), request.body));
  app.put(`${one}/headcount`, async (request) => openings.changeHeadcount(actorOf(request), idParam(request), request.body));
  app.post(`${one}/hold`, async (request) => openings.hold(actorOf(request), idParam(request)));
  app.post(`${one}/resume`, async (request) => openings.resume(actorOf(request), idParam(request)));
  app.post(`${one}/close`, async (request) => openings.close(actorOf(request), idParam(request), request.body));
}

export function candidateRoutes(app: FastifyInstance, { candidates }: Services): void {
  const base = "/api/candidates";
  const one = `${base}/:id`;
  app.get(base, async (request) => candidates.list(request.query));
  app.get(one, async (request) => candidates.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await candidates.create(actorOf(request), request.body)));
  app.put(one, async (request) => candidates.change(actorOf(request), idParam(request), request.body));
}

export function applicationRoutes(app: FastifyInstance, { applications, scorecards }: Services): void {
  const base = "/api/applications";
  const one = `${base}/:id`;
  app.get(base, async (request) => applications.list(request.query));
  app.get(one, async (request) => applications.get(idParam(request)));
  app.get(`${one}/offer-check`, async (request) => applications.offerCheck(idParam(request)));
  app.get(`${one}/stage-times`, async (request) => applications.stageTimes(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await applications.apply(actorOf(request), request.body)));
  app.post(`${one}/move`, async (request) => applications.move(actorOf(request), idParam(request), request.body));
  app.post(`${one}/reject`, async (request) => applications.reject(actorOf(request), idParam(request), request.body));
  app.post(`${one}/withdraw`, async (request) => applications.withdraw(actorOf(request), idParam(request), request.body));
  app.get(`${one}/scorecards`, async (request) =>
    scorecards.list({ ...(request.query as object), applicationId: String(idParam(request)) }),
  );
  app.post(`${one}/scorecards`, async (request, reply) =>
    created(reply, "/api/scorecards", await scorecards.submit(actorOf(request), idParam(request), request.body)),
  );
}

export function scorecardRoutes(app: FastifyInstance, { scorecards }: Services): void {
  const base = "/api/scorecards";
  app.get(base, async (request) => scorecards.list(request.query));
  app.get(`${base}/:id`, async (request) => scorecards.get(idParam(request)));
  app.put(`${base}/:id`, async (request) => scorecards.revise(actorOf(request), idParam(request), request.body));
}

export function reportRoutes(app: FastifyInstance, { reports }: Services): void {
  app.get("/api/reports/time-in-stage", async (request) => reports.timeInStage(request.query));
  app.get("/api/reports/time-in-stage/openings", async (request) => reports.timeInStageByOpening(request.query));
  app.get("/api/reports/rejections", async (request) => reports.rejections(request.query));
}
