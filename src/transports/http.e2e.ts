// End-to-end check of POST /mcp with the real Express app and MCP SDK.
// Guards against "Already connected to a transport" 500s when one McpServer
// is shared across requests.
// Runs in its own `bun test` process (via http.e2e.test.ts): other test files call
// mock.module (express, the SDK transport, node:fs/promises) and bun does not
// undo those mocks between files.
import { describe, it, expect, beforeAll } from "bun:test";
import { startHttpServer } from "./http";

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
