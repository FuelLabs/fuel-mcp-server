import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";
import { createFuelMCPServer } from "../server.js";
import { checkIndexHealth } from "../health.js";

// Request limits for the public POST /mcp endpoint. Without them the SDK
// reads bodies up to 4 MB and accepts JSON-RPC batches of any length.
export const MAX_BODY_SIZE = "256kb";
export const MAX_BATCH_SIZE = 10;

function jsonRpcError(
  res: express.Response,
  status: number,
  code: number,
  message: string
) {
  return res.status(status).json({
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  });
}

// Runs after express.json(). Rejects POST bodies that express.json() did not
// parse (wrong Content-Type), so the SDK never reads the body itself, and
// caps the JSON-RPC batch length.
export function limitJsonRpcRequest(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (req.method !== "POST") return next();
  if (req.body === undefined) {
    return jsonRpcError(
      res,
      415,
      -32000,
      "Unsupported Media Type: Content-Type must be application/json"
    );
  }
  if (Array.isArray(req.body) && req.body.length > MAX_BATCH_SIZE) {
    return jsonRpcError(
      res,
      400,
      -32600,
      `Invalid Request: batch exceeds ${MAX_BATCH_SIZE} messages`
    );
  }
  next();
}

// Maps body-parser errors (413 too large, 400 bad JSON) to JSON-RPC errors.
export function handleBodyError(
  err: any,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.too.large") {
    return jsonRpcError(res, 413, -32600, "Request body too large");
  }
  if (err?.type === "entity.parse.failed") {
    return jsonRpcError(res, 400, -32700, "Parse error");
  }
  return next(err);
}

export interface HttpServerOptions {
  port?: number;
}

export async function startHttpServer(
  options: HttpServerOptions = {}
): Promise<never> {
  const port = options.port || 3500;

  try {
    const app = express();

    function validateAcceptHeader(
      req: express.Request,
      requiredTypes: string[]
    ): boolean {
      const acceptHeader = req.headers.accept;
      if (!acceptHeader) return false;

      return requiredTypes.every((type) => acceptHeader.includes(type));
    }

    app.use((req, res, next) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader(
        "Access-Control-Allow-Methods",
        "POST, GET, DELETE, OPTIONS"
      );
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Accept, Last-Event-ID"
      );
      if (req.method === "OPTIONS") {
        return res.status(204).end();
      }
      next();
    });

    app.use(
      "/mcp",
      express.json({ limit: MAX_BODY_SIZE }),
      limitJsonRpcRequest
    );

    app.post("/mcp", async (req, res) => {
      try {
        if (
          !validateAcceptHeader(req, ["application/json", "text/event-stream"])
        ) {
          return res.status(400).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message:
                "Bad Request: Accept header must include application/json and text/event-stream",
            },
            id: null,
          });
        }

        // Stateless mode: one McpServer + transport per request. An McpServer
        // can only be connected to one transport at a time, so a shared
        // instance fails with "Already connected to a transport".
        const server = createFuelMCPServer();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on("close", () => {
          Promise.all([transport.close(), server.close()]).catch((error) =>
            console.error("Error closing MCP request resources:", error)
          );
        });

        await server.connect(transport);

        await transport.handleRequest(req, res, req.body);
      } catch (error) {
        console.error("Error handling MCP request:", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    });

    app.get("/mcp", async (req, res) => {
      try {
        if (!req.headers.accept?.includes("text/event-stream")) {
          return res.status(400).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message:
                "Bad Request: Accept header must include text/event-stream",
            },
            id: null,
          });
        }

        return res.status(404).json({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Not Found: SSE endpoint disabled for stateless mode",
          },
          id: null,
        });
      } catch (error) {
        console.error("Error handling SSE request:", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    });

    app.delete("/mcp", async (_, res) => {
      return res.status(404).json({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Not Found: Session termination disabled for stateless mode",
        },
        id: null,
      });
    });

    // Probe endpoint: stat-only check, never reads the (large) index file.
    app.get("/health", (_, res) => {
      const index = checkIndexHealth();
      res.json({
        status: index.ready ? "ok" : "degraded",
        timestamp: new Date().toISOString(),
        index,
      });
    });

    app.use("/mcp", (_, res) => {
      res.status(405).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method Not Allowed" },
        id: null,
      });
    });

    app.use(handleBodyError);

    const httpServer = app.listen(port, "0.0.0.0", () => {
      console.log(`Fuel MCP Server running at http://0.0.0.0:${port}/mcp`);
      console.log(`Health check: http://0.0.0.0:${port}/health`);
    });

    process.on("SIGINT", async () => {
      console.log("\nShutting down HTTP server...");

      httpServer.close(() => console.log("HTTP server shutdown complete"));
      process.exit(0);
    });

    return new Promise(() => {});
  } catch (error) {
    console.error("Failed to start HTTP server:", error);
    process.exit(1);
  }
}
