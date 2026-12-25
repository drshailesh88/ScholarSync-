import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checkDueAlerts: vi.fn(), fetchDueFeeds: vi.fn(), queuePdfProcessing: vi.fn() }));
vi.mock("@/lib/systematic-review/living-review", () => ({ checkDueAlerts: mocks.checkDueAlerts }));
vi.mock("@/lib/feeds/feed-fetcher", () => ({ fetchDueFeeds: mocks.fetchDueFeeds }));
vi.mock("@/lib/actions/pdf-pipeline", () => ({ queuePdfProcessing: mocks.queuePdfProcessing }));
vi.mock("@/lib/db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) },
}));

import { GET as checkAlerts } from "../check-alerts/route";
import { GET as fetchFeeds } from "../fetch-feeds/route";
import { GET as warm } from "../warm/route";
import { POST as migratePdfs } from "../../migrate-pdfs/route";

const fetchMock = vi.fn();

const request = (authorization?: string) =>
  new Request("http://localhost/x", { headers: authorization ? { authorization } : {} });

describe.each([
  ["check-alerts", checkAlerts, "CRON_SECRET"],
  ["fetch-feeds", fetchFeeds, "CRON_SECRET"],
  ["warm", warm, "CRON_SECRET"],
  ["migrate-pdfs", migratePdfs, "MIGRATION_SECRET"],
])("%s", (_name, handler, env) => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkDueAlerts.mockResolvedValue([]);
    mocks.fetchDueFeeds.mockResolvedValue({ feedsProcessed: 0, totalNewArticles: 0, errors: [] });
    fetchMock.mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MEDCPT_SEARCH_URL", "https://search.example");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([undefined, ""])("refuses everyone when its secret is '%s'", async (secret) => {
    vi.stubEnv(env, secret);
    for (const auth of [undefined, "Bearer ", "Bearer undefined", "Bearer x"]) {
      expect((await handler(request(auth))).status).toBe(401);
    }
    expect(mocks.checkDueAlerts).not.toHaveBeenCalled();
    expect(mocks.fetchDueFeeds).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lets in only the right secret", async () => {
    vi.stubEnv(env, "s3cret");
    for (const auth of [undefined, "s3cret", "Bearer wrong", "Bearer s3cret2"]) {
      expect((await handler(request(auth))).status).toBe(401);
    }
    expect((await handler(request("Bearer s3cret"))).status).toBe(200);
  });
});
