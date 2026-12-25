import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { users } from "@/lib/db/schema";

const mockDb = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
}));
const mockLoggerWithRequestId = vi.hoisted(() => vi.fn());
const mockLogError = vi.hoisted(() => vi.fn());

let insertValuesMock: ReturnType<typeof vi.fn>;
let onConflictDoUpdateMock: ReturnType<typeof vi.fn>;
let updateSetMock: ReturnType<typeof vi.fn>;
let updateWhereMock: ReturnType<typeof vi.fn>;

vi.mock("@/lib/db", () => ({ db: mockDb }));

vi.mock("@/lib/logger", () => ({
  logger: {
    withRequestId: mockLoggerWithRequestId,
  },
}));

vi.mock("@/lib/db/schema", () => ({
  users: {
    id: "users.id",
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(() => "eq-filter"),
}));

import { POST } from "../route";

const KEY = Buffer.from("a-clerk-signing-key").toString("base64");

function makeRequest(payload: unknown, sentBody = JSON.stringify(payload)): NextRequest {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac("sha256", Buffer.from(KEY, "base64"))
    .update(`msg_1.${timestamp}.${JSON.stringify(payload)}`)
    .digest("base64");
  return new Request("http://localhost/api/webhooks/clerk", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "svix-id": "msg_1",
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${signature}`,
    },
    body: sentBody,
  }) as NextRequest;
}

describe("POST /api/webhooks/clerk", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CLERK_WEBHOOK_SECRET = `whsec_${KEY}`;
    mockLoggerWithRequestId.mockReturnValue({ error: mockLogError });

    onConflictDoUpdateMock = vi.fn().mockResolvedValue(undefined);
    insertValuesMock = vi.fn().mockReturnValue({ onConflictDoUpdate: onConflictDoUpdateMock });
    mockDb.insert.mockReturnValue({ values: insertValuesMock });

    updateWhereMock = vi.fn().mockResolvedValue(undefined);
    updateSetMock = vi.fn().mockReturnValue({ where: updateWhereMock });
    mockDb.update.mockReturnValue({ set: updateSetMock });
  });

  it("upserts user data for user.created event", async () => {
    const res = await POST(
      makeRequest({
        type: "user.created",
        data: {
          id: "user_1",
          first_name: "Ada",
          last_name: "Lovelace",
          image_url: "https://avatar",
          email_addresses: [{ email_address: "ada@example.com" }],
        },
      })
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(mockDb.insert).toHaveBeenCalledOnce();
    expect(mockDb.insert).toHaveBeenCalledWith(users);
    expect(insertValuesMock).toHaveBeenCalledWith({
      id: "user_1",
      email: "ada@example.com",
      full_name: "Ada Lovelace",
      avatar_url: "https://avatar",
    });
    expect(onConflictDoUpdateMock).toHaveBeenCalledWith({
      target: users.id,
      set: expect.objectContaining({
        email: "ada@example.com",
        full_name: "Ada Lovelace",
        avatar_url: "https://avatar",
        updated_at: expect.any(Date),
      }),
    });
  });

  it("returns 400 when required payload shape is missing", async () => {
    const res = await POST(makeRequest({ type: "user.created", data: null }));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Missing type or data" });
  });

  it("refuses an unsigned or altered body", async () => {
    const event = { type: "user.deleted", data: { id: "user_1" } };
    const unsigned = new Request("http://localhost/api/webhooks/clerk", {
      method: "POST",
      body: JSON.stringify(event),
    }) as NextRequest;

    expect((await POST(unsigned)).status).toBe(401);
    expect((await POST(makeRequest(event, `${JSON.stringify(event)} `))).status).toBe(401);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it.each([undefined, ""])("refuses when the signing secret is '%s'", async (secret) => {
    if (secret === undefined) delete process.env.CLERK_WEBHOOK_SECRET;
    else process.env.CLERK_WEBHOOK_SECRET = secret;
    const res = await POST(makeRequest({ type: "user.deleted", data: { id: "user_1" } }));
    expect(res.status).toBe(503);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("returns 500 when database operation fails", async () => {
    const onConflictDoUpdate = vi.fn().mockRejectedValue(new Error("db failed"));
    const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
    mockDb.insert.mockReturnValue({ values });

    const res = await POST(
      makeRequest({
        type: "user.updated",
        data: { id: "user_1", email_addresses: [] },
      })
    );

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Webhook processing failed" });
  });
});
