// End-to-end check of POST /mcp with the real Express app and MCP SDK.
// Guards against "Already connected to a transport" 500s when one McpServer
// is shared across requests.
// Runs in its own `bun test` process (via http.e2e.test.ts): other test files call
// mock.module (express, the SDK transport, node:fs/promises) and bun does not
// undo those mocks between files.
import { describe, it, expect, beforeAll } from "bun:test";
import { startHttpServer, MAX_BATCH_SIZE } from "./http";

const port = 3600 + Math.floor(Math.random() * 1000);
const url = `http://127.0.0.1:${port}/mcp`;

function post(id: number, method: string, params: object = {}) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

async function readResult(res: Response) {
  const text = await res.text();
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice("data: ".length);
  return JSON.parse(data ?? text);
}

describe("POST /mcp (real server)", () => {
  beforeAll(async () => {
    startHttpServer({ port });
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(`http://127.0.0.1:${port}/health`);
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error("HTTP server did not start");
  });

  it("serves sequential requests", async () => {
    for (let id = 1; id <= 3; id++) {
      const res = await post(id, "tools/list");
      expect(res.status).toBe(200);
      const body = await readResult(res);
      expect(body.id).toBe(id);
      expect(body.error).toBeUndefined();
      expect(body.result.tools.map((t: any) => t.name)).toContain(
        "provideStdContext"
      );
    }
  });

  it("serves concurrent requests", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => 100 + i);
    const results = await Promise.all(
      ids.map(async (id) => {
        const res = await post(id, "tools/list");
        return { status: res.status, body: await readResult(res) };
      })
    );
    for (const [i, { status, body }] of results.entries()) {
      expect(status).toBe(200);
      expect(body.id).toBe(ids[i]);
      expect(body.error).toBeUndefined();
    }
  });

  function postRaw(body: string, contentType = "application/json") {
    return fetch(url, {
      method: "POST",
      headers: {
        "content-type": contentType,
        accept: "application/json, text/event-stream",
      },
      body,
    });
  }

  it("rejects a body larger than the limit with 413", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { pad: "x".repeat(300 * 1024) },
    });
    const res = await postRaw(big);
    expect(res.status).toBe(413);
    expect(((await res.json()) as any).error.code).toBe(-32600);
  });

  it("rejects a JSON-RPC batch longer than the limit with 400", async () => {
    const batch = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i,
      method: "tools/list",
    }));
    const res = await postRaw(JSON.stringify(batch));
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe(-32600);
  });

  it("rejects invalid JSON with a JSON-RPC parse error", async () => {
    const res = await postRaw("{not json");
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe(-32700);
  });

  it("rejects a non-JSON Content-Type with 415", async () => {
    const res = await postRaw("{}", "text/plain");
    expect(res.status).toBe(415);
  });

  it("returns the Sway std context from provideStdContext", async () => {
    const res = await post(200, "tools/call", {
      name: "provideStdContext",
      arguments: {},
    });
    expect(res.status).toBe(200);
    const body = await readResult(res);
    const text = body.result.content[0].text as string;
    expect(text).toStartWith("Sway Standard Library Paths and Types:");
    expect(text).not.toContain("ENOENT");
  });
});
