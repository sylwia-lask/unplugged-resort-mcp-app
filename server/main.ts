import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { readFile } from "node:fs/promises";
import { createServer as createHttpServer, type IncomingMessage } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./server.js";

// dist/server/main.js -> dist/ui/<name>/index.html (built by scripts/build-ui.mjs)
const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ui");
const loadUi = (dir: string) => readFile(path.join(UI_DIR, dir, "index.html"), "utf-8");

const PORT = Number(process.env.PORT ?? 3001);
// Loopback only by default. Set HOST=0.0.0.0 to expose the demo on the network.
const HOST = process.env.HOST ?? "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

class BodyTooLargeError extends Error {}

/** Reads the request body, counting bytes as they arrive (Content-Length can be absent or wrong). */
async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

// Plain node:http, stateless mode: a fresh McpServer + transport per request.
const http = createHttpServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (url.pathname !== "/mcp") {
    res.writeHead(url.pathname === "/" ? 200 : 404, { "content-type": "text/plain" });
    res.end(url.pathname === "/" ? "UNPLUGGED Resort MCP server. MCP endpoint: /mcp" : "Not found");
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS).end();
    return;
  }

  for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);

  // Bound request size: tool arguments here are tiny. The body is read here, with a byte count,
  // and handed to the transport pre-parsed.
  let parsedBody: unknown;
  if (req.method === "POST") {
    if (Number(req.headers["content-length"] ?? 0) > MAX_BODY_BYTES) {
      res.writeHead(413, { "content-type": "text/plain", connection: "close" }).end("Request too large");
      return;
    }
    try {
      parsedBody = JSON.parse((await readBody(req)).toString("utf-8"));
    } catch (error) {
      const tooLarge = error instanceof BodyTooLargeError;
      res.writeHead(tooLarge ? 413 : 400, { "content-type": "application/json", connection: "close" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: tooLarge ? -32600 : -32700, message: tooLarge ? "Request too large" : "Parse error" },
          id: null,
        }),
      );
      return;
    }
  }

  const server = createServer(loadUi);
  const transport = new NodeStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true, // plain JSON replies instead of SSE streams
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch (error) {
    console.error("[mcp] error:", error);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        }),
      );
    }
  }
});

http.listen(PORT, HOST, () => {
  console.log(`UNPLUGGED Resort MCP server listening on http://${HOST}:${PORT}/mcp`);
});
