import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getStorageDocument: vi.fn(), updateSlide: vi.fn() }));
vi.mock("@liveblocks/node", async (original) => ({
  ...(await original<typeof import("@liveblocks/node")>()),
  Liveblocks: class {
    getStorageDocument = mocks.getStorageDocument;
  },
}));
vi.mock("@/lib/actions/presentations", () => ({ updateSlide: mocks.updateSlide }));

import { POST } from "../route";

const KEY = Buffer.from("a-liveblocks-signing-key").toString("base64");
const event = { type: "storageUpdated", data: { roomId: "presentation:7", projectId: "p", updatedAt: "2026-01-01" } };

function makeRequest(body: string, signedBody = body) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac("sha256", Buffer.from(KEY, "base64"))
    .update(`msg_1.${timestamp}.${signedBody}`)
    .digest("base64");
  return new Request("http://localhost/api/liveblocks-webhook", {
    method: "POST",
    headers: {
      "webhook-id": "msg_1",
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
    body,
  });
}

describe("POST /api/liveblocks-webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("LIVEBLOCKS_SECRET_KEY", "sk_test");
    vi.stubEnv("LIVEBLOCKS_WEBHOOK_SECRET", `whsec_${KEY}`);
    mocks.getStorageDocument.mockResolvedValue({ data: { slides: { "3": { title: "Hello" } } } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("saves slides for a signed event", async () => {
    const res = await POST(makeRequest(JSON.stringify(event)));
    expect(res.status).toBe(200);
    expect(mocks.updateSlide).toHaveBeenCalledWith(3, expect.objectContaining({ title: "Hello" }));
  });

  it("refuses an unsigned or altered body", async () => {
    const body = JSON.stringify(event);
    const unsigned = new Request("http://localhost/x", { method: "POST", body });
    expect((await POST(unsigned)).status).toBe(401);
    expect((await POST(makeRequest(`${body} `, body))).status).toBe(401);
    expect(mocks.getStorageDocument).not.toHaveBeenCalled();
  });

  it.each([undefined, ""])("refuses when the signing secret is '%s'", async (secret) => {
    vi.stubEnv("LIVEBLOCKS_WEBHOOK_SECRET", secret);
    expect((await POST(makeRequest(JSON.stringify(event)))).status).toBe(503);
    expect(mocks.getStorageDocument).not.toHaveBeenCalled();
  });
});
