// Cloudflare Workers entry point. Same stateless MCP server as main.ts, on Web Standard Request/Response.
// The widget HTML files are bundled into the Worker by wrangler (imported as text), so no file system is needed.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import analogHtml from "../dist/ui/analog/index.html";
import customHtml from "../dist/ui/custom/index.html";
import dashboardHtml from "../dist/ui/dashboard/index.html";
import { createServer } from "./server.js";

const UI: Record<string, string> = { analog: analogHtml, dashboard: dashboardHtml, custom: customHtml };
const loadUi = async (dir: string): Promise<string> => {
  const html = UI[dir];
  if (html === undefined) throw new Error(`Unknown UI: ${dir}`);
  return html;
};

const MAX_BODY_BYTES = 16 * 1024;
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS } });
}

function rpcError(status: number, code: number, message: string): Response {
  return json(status, { jsonrpc: "2.0", error: { code, message }, id: null });
}

/** Cloudflare Rate Limiting binding (see wrangler.toml). Optional so the code also runs without it. */
interface Env {
  RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request: Request, env: Env = {}): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") {
      return url.pathname === "/"
        ? new Response("UNPLUGGED Resort MCP server. MCP endpoint: /mcp", { headers: { "content-type": "text/plain" } })
        : new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // Per-IP rate limit. Approximate and counted per Cloudflare location.
    if (env.RATE_LIMITER) {
      const key = request.headers.get("cf-connecting-ip") ?? "unknown";
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) {
        const response = rpcError(429, -32000, "Too many requests, slow down");
        response.headers.set("Retry-After", "60");
        return response;
      }
    }

    // Bound request size: tool arguments here are tiny.
    let parsedBody: unknown;
    if (request.method === "POST") {
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
        return rpcError(413, -32600, "Request too large");
      }
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > MAX_BODY_BYTES) return rpcError(413, -32600, "Request too large");
      try {
        parsedBody = JSON.parse(new TextDecoder().decode(buffer));
      } catch {
        return rpcError(400, -32700, "Parse error");
      }
    }

    // Stateless mode: a fresh McpServer + transport per request.
    const server = createServer(loadUi);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody });
      const headers = new Headers(response.headers);
      for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      console.error("[mcp] error:", error);
      return rpcError(500, -32603, "Internal server error");
    }
  },
};
