import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { POST } from "../route";

const ENV = "MANAN_MCP_API_KEY";
const TOKEN = "test-mcp-secret";

function mcpRequest(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    }),
  });
}

describe("/api/mcp authorization gate", () => {
  let original: string | undefined;

  beforeAll(() => {
    original = process.env[ENV];
    process.env[ENV] = TOKEN;
  });

  afterAll(() => {
    if (original === undefined) delete process.env[ENV];
    else process.env[ENV] = original;
  });

  it("rejects a request with no Authorization header (401)", async () => {
    const res = await POST(mcpRequest());
    expect(res.status).toBe(401);
  });

  it("does not advertise an OAuth flow in the 401 (static bearer only)", async () => {
    const res = await POST(mcpRequest());
    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get("www-authenticate") ?? "";
    expect(wwwAuth).not.toContain("resource_metadata");
  });

  it("rejects a request with an invalid bearer token (401)", async () => {
    const res = await POST(mcpRequest({ Authorization: "Bearer wrong-token" }));
    expect(res.status).toBe(401);
  });

  it("does not return 401 when a valid bearer token is supplied", async () => {
    const res = await POST(mcpRequest({ Authorization: `Bearer ${TOKEN}` }));
    expect(res.status).not.toBe(401);
  });
});

describe("/api/mcp with no key configured", () => {
  let original: string | undefined;

  beforeAll(() => {
    original = process.env[ENV];
    delete process.env[ENV];
  });

  afterAll(() => {
    if (original === undefined) delete process.env[ENV];
    else process.env[ENV] = original;
  });

  it("is open outside production", async () => {
    const res = await POST(mcpRequest());
    expect(res.status).toBe(200);
  });

  it("refuses everyone in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await POST(mcpRequest())).status).toBe(503);
      expect((await POST(mcpRequest({ Authorization: "Bearer anything" }))).status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
