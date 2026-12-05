import type { Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const recruiter = "user1";
const historyDays = 60;

type Step = () => Promise<unknown>;

/**
 * Replays 60 days of hiring up to today, so the sample records pass the same rules as real ones: an opening that is
 * filled, one on hold, one closed, and applications in every stage.
 */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).openings.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const past = new ManualClock(atTime(addDays(today, -historyDays), 8));
  const { openings, candidates, applications, scorecards } = servicesAt(past);

  const backend = (
    await openings.create(recruiter, {
      code: "ENG-01",
      title: "Backend Developer",
      department: "Engineering",
      headcount: 2,
      requiredStages: ["Screening", "Interview"],
      minScorecards: 2,
      minAverageScore: 3.5,
      criteria: [
        { name: "Technical skills", weight: 50 },
        { name: "Communication", weight: 30 },
        { name: "Teamwork", weight: 20 },
      ],
    })
  ).id;
  const support = (
    await openings.create(recruiter, {
      code: "SUP-01",
      title: "Support Specialist",
      department: "Customer Support",
      headcount: 1,
      requiredStages: ["Screening"],
      minScorecards: 1,
      minAverageScore: 3,
      criteria: [
        { name: "Product knowledge", weight: 40 },
        { name: "Communication", weight: 60 },
      ],
    })
  ).id;
  const analyst = (
    await openings.create(recruiter, {
      code: "DAT-01",
      title: "Data Analyst",
      department: "Analytics",
      headcount: 1,
      requiredStages: ["Interview"],
      minScorecards: 2,
      minAverageScore: 3.5,
      criteria: [
        { name: "Analysis", weight: 60 },
        { name: "Communication", weight: 40 },
      ],
    })
  ).id;
  const operations = (
    await openings.create(recruiter, {
      code: "OPS-01",
      title: "Operations Coordinator",
      department: "Operations",
      headcount: 1,
      requiredStages: [],
      minScorecards: 1,
      minAverageScore: 3,
      criteria: [{ name: "Organisation", weight: 1 }],
    })
  ).id;

  const candidateIds: number[] = [];
  for (let number = 1; number <= 14; number++) {
    const code = `C-${String(number).padStart(3, "0")}`;
    const created = await candidates.create(recruiter, {
      code,
      name: `Candidate ${code.slice(2)}`,
      email: `candidate${number}@example.com`,
    });
    candidateIds.push(created.id);
  }
  const candidate = (number: number) => candidateIds[number - 1] ?? 0;

  /** The application of each candidate number, by the order they applied. */
  const applicationOf = new Map<string, number>();
  const apply =
    (key: string, openingId: number, number: number): Step =>
    async () => {
      applicationOf.set(key, (await applications.apply(recruiter, { openingId, candidateId: candidate(number) })).id);
    };
  const app = (key: string) => applicationOf.get(key) ?? 0;
  const move =
    (key: string, stage: string, extra: object = {}): Step =>
    () =>
      applications.move(recruiter, app(key), { stage, ...extra });
  const score =
    (key: string, interviewer: string, values: number[], recommendation = "Yes"): Step =>
    async () => {
      const { criteria } = openings.get((await applications.get(app(key))).openingId);
      const scores = criteria.map((criterion, index) => ({ criterion: criterion.name, score: values[index] ?? 3 }));
      await scorecards.submit(interviewer, app(key), { interviewer, scores, recommendation });
    };
  const startDate = (daysAgo: number) => ({ startDate: addDays(today, 30 - daysAgo) });

  /** What happened, and how many days ago. */
  const history: [number, Step][] = [
    [58, apply("b1", backend, 1)],
    [58, apply("b2", backend, 2)],
    [57, apply("s1", support, 3)],
    [56, apply("b3", backend, 4)],
    [55, apply("s2", support, 5)],
    [54, move("b1", "Screening")],
    [54, move("b2", "Screening")],
    [53, move("s1", "Screening")],
    [52, () => applications.reject(recruiter, app("b3"), { reason: "NotEnoughExperience" })],
    [50, apply("o1", operations, 6)],
    [50, apply("o2", operations, 7)],
    [48, move("b1", "Interview")],
    [47, score("s1", "interviewer3", [4, 4])],
    [46, move("s1", "Offer")],
    [45, move("b2", "Interview")],
    [44, score("b1", "interviewer1", [5, 4, 4], "StrongYes")],
    [43, score("b1", "interviewer2", [4, 4, 5])],
    [42, move("s1", "Hired", startDate(42))],
    [41, () => applications.withdraw(recruiter, app("s2"), { note: "Took another job" })],
    [40, score("b2", "interviewer1", [3, 3, 2], "No")],
    [40, move("b1", "Offer", { note: "Offer sent" })],
    [39, score("b2", "interviewer2", [2, 3, 3], "No")],
    [38, () => applications.reject(recruiter, app("b2"), { reason: "FailedAssessment", note: "Average score below the bar" })],
    [36, move("b1", "Hired", startDate(36))],
    [35, apply("d1", analyst, 8)],
    [34, apply("d2", analyst, 9)],
    [33, move("d1", "Interview", { note: "Screening is not required for this role" })],
    [30, () => openings.close(recruiter, operations, { reason: "Budget moved to next year" })],
    [28, apply("b4", backend, 10)],
    [27, apply("b5", backend, 11)],
    [26, apply("b6", backend, 2)],
    [24, score("d1", "interviewer4", [4, 3])],
    [22, () => openings.hold(recruiter, analyst)],
    [20, move("b4", "Screening")],
    [18, move("b5", "Screening")],
    [16, move("b4", "Interview")],
    [14, score("b4", "interviewer1", [4, 5, 4], "StrongYes")],
    [12, score("b4", "interviewer2", [4, 4, 4])],
    [10, move("b4", "Offer")],
    [8, move("b5", "Interview")],
    [6, score("b5", "interviewer1", [4, 3, 4])],
    [4, apply("b7", backend, 12)],
    [3, move("b7", "Screening")],
    [2, apply("b8", backend, 13)],
    [1, () => applications.withdraw(recruiter, app("b8"), { note: "Applied twice by mistake" })],
    [1, apply("b9", backend, 14)],
  ];

  for (const [daysAgo, step] of history) {
    past.set(atTime(addDays(today, -daysAgo), 10));
    await step();
  }
  return true;
}
