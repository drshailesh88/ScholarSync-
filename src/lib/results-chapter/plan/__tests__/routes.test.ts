import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  limit: vi.fn(),
  configured: vi.fn(),
  call: vi.fn(),
  polish: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: mocks.user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.limit, RATE_LIMITS: { analysis: { limit: 20, windowSeconds: 3600 } } }));
vi.mock("@/lib/logger", () => ({ logger: { withRequestId: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }));
vi.mock("@/lib/results-chapter/plan/model", () => ({
  isResultsChapterModelConfigured: mocks.configured,
  resultsChapterModel: () => mocks.call,
}));
vi.mock("@/lib/results-chapter/plan/polish", async (original) => ({
  ...(await original<typeof import("../polish")>()),
  polishParagraphs: mocks.polish,
}));

import { POST as planRoute } from "@/app/api/results-chapter/plan/route";
import { POST as polishRoute } from "@/app/api/results-chapter/polish/route";
import { asProfile, cohort, plan } from "./fixtures";

const request = (body: unknown) =>
  new Request("http://localhost/api/results-chapter", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const planBody = { question: "Is infection commoner in treatment group B?", profile: asProfile(cohort) };
const output = {
  spec: { id: "a", type: "describe", title: "Patients", variables: ["age"] },
  results: [],
  tables: [],
  figures: [],
  rCode: "",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue("user_1");
  mocks.limit.mockResolvedValue(null);
  mocks.configured.mockReturnValue(true);
});

describe.each([
  ["plan", planRoute, planBody],
  ["polish", polishRoute, { paragraphs: ["Mean age was 50."], outputs: [output] }],
] as const)("the %s route", (_name, route, body) => {
  it("turns away a visitor who is not signed in, before anything else", async () => {
    mocks.user.mockRejectedValue(new Error("no session"));
    expect((await route(request(body))).status).toBe(401);
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("passes on the rate limiter's answer", async () => {
    mocks.limit.mockResolvedValue(new Response(null, { status: 429 }));
    expect((await route(request(body))).status).toBe(429);
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it("refuses a body that is not JSON or has the wrong shape", async () => {
    expect((await route(request("not json"))).status).toBe(400);
    expect((await route(request({ question: "short" }))).status).toBe(400);
  });
});

describe("the plan route", () => {
  it("returns the model's plan", async () => {
    mocks.call.mockResolvedValue(
      JSON.stringify(plan([{ id: "main", type: "compare_groups", title: "Infection by group", group: "treatment_group", variables: ["infection"] }])),
    );
    const res = await planRoute(request(planBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ source: "model", calls: 1, plan: { analyses: [{ id: "main" }] } });
  });
  it("keeps the list of what is left out through the second round", async () => {
    const draft = plan([{ id: "main", type: "compare_groups", title: "Infection by group", group: "treatment_group", variables: ["infection"] }]);
    mocks.call.mockResolvedValue(JSON.stringify({ ...draft, leftOut: [] }));
    const leftOut = [{ what: "Quality of life", why: "No column for it" }];
    const res = await planRoute(request({ ...planBody, draft, leftOut, answers: [{ question: "q", answer: "a" }] }));
    expect(await res.json()).toMatchObject({ leftOut });
  });
  it("never lets patient rows reach the model", async () => {
    const rows = [{ name: "Asha Rao" }];
    expect((await planRoute(request({ ...planBody, rows }))).status).toBe(400);
    mocks.call.mockResolvedValue("{}");
    await planRoute(request({ ...planBody, profile: { ...asProfile(cohort), patients: rows } }));
    expect(mocks.call).toHaveBeenCalled();
    expect(JSON.stringify(mocks.call.mock.calls)).not.toContain("Asha Rao");
  });
  it("still plans when no AI service is configured or it fails", async () => {
    mocks.configured.mockReturnValue(false);
    expect(await (await planRoute(request(planBody))).json()).toMatchObject({ source: "auto" });
    mocks.configured.mockReturnValue(true);
    mocks.call.mockRejectedValue(new Error("overloaded"));
    const res = await planRoute(request(planBody));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.source).toBe("auto");
    expect(body.warnings.length).toBeGreaterThan(0);
  });
});

describe("the polish route", () => {
  const body = { paragraphs: ["Mean age was 50."], outputs: [output] };
  it("returns the polished paragraphs", async () => {
    mocks.polish.mockResolvedValue([{ text: "The mean age was 50.", changed: true }]);
    const res = await polishRoute(request(body));
    expect(await res.json()).toEqual({ paragraphs: [{ text: "The mean age was 50.", changed: true }] });
  });
  it("says plainly when it cannot run", async () => {
    mocks.polish.mockRejectedValue(new Error("overloaded"));
    expect((await polishRoute(request(body))).status).toBe(502);
    mocks.configured.mockReturnValue(false);
    expect((await polishRoute(request(body))).status).toBe(503);
  });
});
