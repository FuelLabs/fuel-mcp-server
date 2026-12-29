import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test";

const mockQueryDocs = mock(async () => [
  { item: { metadata: { content: "Sway is a language.", source: "sway.md" } }, score: 0.9 },
]);

mock.module("./query.js", () => ({
  queryDocs: mockQueryDocs,
  log: () => {},
  getServerQueryConfig: () => ({
    indexPath: process.env.VECTRA_INDEX_PATH || "./vectra_index",
    modelName: process.env.EMBEDDING_MODEL || "Xenova/all-MiniLM-L6-v2",
  }),
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createFuelMCPServer, MAX_QUERY_LENGTH, MAX_RESULTS } from "./server";

async function connect() {
  const server = createFuelMCPServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return { client, server };
}

describe("searchFuelDocs tool", () => {
  let client: Client;
  let server: Awaited<ReturnType<typeof connect>>["server"];
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    mockQueryDocs.mockClear();
    process.env.VECTRA_INDEX_PATH = "/srv/index";
    process.env.EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
    ({ client, server } = await connect());
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    process.env = { ...savedEnv };
  });

  it("does not expose indexPath or modelName in the public schema", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "searchFuelDocs");
    expect(tool).toBeDefined();
    const props = Object.keys((tool!.inputSchema as any).properties ?? {});
    expect(props.sort()).toEqual(["nResults", "query"]);
  });

  it("ignores client-supplied indexPath/modelName and uses server config", async () => {
    const res = await client.callTool({
      name: "searchFuelDocs",
      arguments: {
        query: "what is sway",
        indexPath: "/app",
        modelName: "../../../../etc",
      },
    });
    expect(res.isError).toBeFalsy();
    expect(mockQueryDocs).toHaveBeenCalledTimes(1);
    expect(mockQueryDocs).toHaveBeenCalledWith(
      "what is sway",
      "/srv/index",
      "Xenova/all-MiniLM-L6-v2",
      undefined
    );
  });

  // The SDK returns input validation failures as an isError tool result.
  async function expectInvalid(args: Record<string, unknown>) {
    const res: any = await client.callTool({
      name: "searchFuelDocs",
      arguments: args,
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/validation error/i);
  }

  it("rejects oversized query and nResults", async () => {
    await expectInvalid({ query: "a".repeat(MAX_QUERY_LENGTH + 1) });
    await expectInvalid({ query: "sway", nResults: MAX_RESULTS + 1 });
    expect(mockQueryDocs).not.toHaveBeenCalled();
  });
});
