# UNPLUGGED Resort: an MCP Apps demo

> "There's nothing smart about us." · "Escape technology using AI." · "No app required. Except this one. Sorry."

**Live demo:** add this URL as a custom MCP server/connector in your MCP Apps host: `https://unplugged-resort.sylwia-lask.workers.dev/mcp`
(It is an MCP endpoint for clients, not a web page.)

A fictional hotel booking app for people who are tired of technology, built with [MCP Apps](https://github.com/modelcontextprotocol/ext-apps). It exists to show how MCP Apps work. All data is fictional, nothing is stored or charged, and the server has no authentication, so run it locally or as a throwaway demo.

## What are MCP Apps?

MCP Apps let an MCP server return an interactive UI, not only text. A tool points to a `ui://` resource through `_meta.ui.resourceUri`. The host (ChatGPT, the ext-apps basic host, and others) reads that resource, which is a single HTML file, and renders it in a sandboxed iframe. The iframe talks to the host through JSON-RPC over `postMessage`. The `App` class from `@modelcontextprotocol/ext-apps` wraps that protocol.

## Project layout

```
shared/catalog.ts   Catalog, types, validation rules, pure price + detox score functions (server AND UIs)
server/server.ts    MCP server: 6 tools, 3 ui:// resources
server/main.ts      node:http + stateless Streamable HTTP at /mcp
ui/shared/session.ts  Local state + all MCP Apps host communication (shared by the UIs)
ui/analog/          UI 1: calm countryside hotel
ui/dashboard/       UI 2: UNPLUGGED PRO, the absurd enterprise dashboard
ui/custom/          UI 3 (optional): one UI configured by validated options
scripts/build-ui.mjs   Vite build: one self-contained HTML file per UI
scripts/smoke-test.mjs End-to-end checks against the running server
```

## Run

Requires Node.js 20+.

```bash
npm install
npm run build   # type-check, compile server, bundle each UI to dist/ui/<name>/index.html
npm start       # http://localhost:3001/mcp  (PORT env var overrides)
npm test        # smoke tests against the running server (start it first)
```

Rebuild after changing UI code. Restart `npm start` after changing server code.

## Tools

| Tool | Visibility | Purpose |
|---|---|---|
| `get_resort_services` | model + app | Lists services and prices |
| `show_analog_booking` | model | Shows the Analog Experience (`ui://unplugged/analog.html`) |
| `show_advanced_booking` | model | Shows UNPLUGGED PRO (`ui://unplugged/dashboard.html`) |
| `show_custom_booking` | model | Shows the configurable UI (`ui://unplugged/custom.html`) |
| `calculate_quote` | app only | Authoritative server-side price breakdown |
| `book_stay` | app only | Simulated booking: recalculates the total, returns a fictional reference |

`show_*` tools accept `nights` (1-30), `selectedServiceIds` and `budget`. `show_custom_booking` takes them inside a `config` object together with `theme` (nature, enterprise, minimal), `density`, `largeText`, `showDetoxScore` and `showPriceBreakdown`.

App-only tools use `_meta.ui.visibility: ["app"]`. Hosts leave them out of the model's tool list, but the widget can still call them.

## How the model picks an interface

One server exposes several UI resources. Each `show_*` tool is linked to one of them through `_meta.ui.resourceUri`. The model chooses by reading the **tool descriptions**: the analog tool says it is for simplicity and relaxation, the advanced tool says it is for metrics, budgets and a humorous technical experience. There is no routing code. `show_custom_booking` shows a different approach: instead of choosing between two prebuilt UIs, the model fills in a bounded configuration (enums and booleans). The server validates it and the UI maps it to CSS attributes. The model never sends HTML, CSS or JavaScript.

## Communication flow

```
1. User prompt -> LLM (in the host) chooses show_analog_booking with {nights: 3, ...}
2. Host -> MCP server: tools/call. Server validates and returns structuredContent {nights, selectedServiceIds, budget}
3. Host -> MCP server: resources/read ui://unplugged/analog.html, renders it in a sandboxed iframe
4. Host -> widget: ui/notifications/tool-input   (what the model asked for)   -> app.ontoolinput
5. Host -> widget: ui/notifications/tool-result  (what the server returned)   -> app.ontoolresult
6. Widget -> host -> server: tools/call book_stay / calculate_quote           -> app.callServerTool()
7. Widget -> host: ui/update-model-context  (silent, used on the next turn)   -> app.updateModelContext()
8. Widget -> host: ui/message  (a user message; the model answers now)        -> app.sendMessage()
```

The widget never contacts the server directly, and the server never contacts the LLM. Every request passes through the host.

## What needs the LLM and what does not

| Action | Goes through | LLM involved? |
|---|---|---|
| Toggle services, change nights or budget, live total, detox score, breakdown | Local JS in the iframe | No |
| Verify quote, Book | `callServerTool` -> host -> MCP server | No |
| Sync configuration to model context | `updateModelContext` (debounced, only when the text changed) | Not now. The model sees it on its next turn |
| "Ask AI to optimize my stay" | `sendMessage` | Yes, the host's model answers |
| Opening a widget | The model calls a `show_*` tool | Yes |

This is why the app needs **no LLM API key**: it never calls a model. The host owns the model and the conversation. The app only offers tools and UI, and asks the host to pass information to the model.

The activity log in each UI marks every line as `LOCAL`, `HOST`, `SYSTEM` or `ERROR`, so you can watch this happen. Hosts that lack a capability (`serverTools`, `updateModelContext`, `message`) produce an `ERROR` line instead of a silent failure.

## Security notes

- Tool arguments are validated twice: zod bounds (nights 1-30, at most 8 services, budget limit) and `validateBookingRequest`, which rejects unknown and duplicate service IDs.
- Prices from the client are never used. `book_stay` and `calculate_quote` recompute from the server catalog.
- No server state, no persistence, no personal data. Each request gets a fresh `McpServer`, so widgets cannot affect each other.
- Request bodies over 16 KB get a 413. Responses are small by construction.
- UIs write text with `textContent`, never `innerHTML`, and load no external resources, so no CSP configuration is needed.
- CORS is `*` because the server has no cookies or credentials. Add real authentication before exposing anything beyond a demo.

## Test with MCP Inspector

```bash
npx @modelcontextprotocol/inspector@latest
```

Choose Streamable HTTP and URL `http://localhost:3001/mcp`. List tools (Inspector shows the app-only tools too, because it is not a model), run `show_analog_booking`, and read the three `ui://unplugged/*` resources. Inspector does not render the widgets.

## Test the UIs with the MCP Apps basic host

```bash
git clone https://github.com/modelcontextprotocol/ext-apps.git
cd ext-apps && npm install
cd examples/basic-host && npm start
```

Open http://localhost:8080, pick a tool, edit the JSON input, for example `{"nights": 3, "selectedServiceIds": ["no-wifi", "paper-books"], "budget": 500}`, and click **Call Tool**. The basic host does not implement `sendMessage`, so "Ask AI" shows an `ERROR` line there. That is the graceful-degradation path working as intended.

## Use in ChatGPT

1. Keep `npm start` running and run `ngrok http 3001`. Copy the `https://<subdomain>.ngrok-free.app` URL.
2. In ChatGPT, open Plugins, click the plus, choose **Add custom MCP server**, enter a name, and set the URL to `https://<subdomain>.ngrok-free.app/mcp` with no authentication. See [Connect and test your plugin](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt).
3. Install it, start a new conversation, type `@` and select it.
4. After changing tools or metadata, click **Refresh** on the connection and start a new conversation.

No ChatGPT-specific metadata is used. ChatGPT implements the standard MCP Apps protocol.

Hosting for free: the server is a single stateless Node process that reads `PORT`, keeps no data and needs no secrets, so any free Node host can run `npm run build && npm start`. A public demo runs on Cloudflare Workers, see below.

## Example prompts

- "I need a relaxing weekend away from technology. Please keep the booking experience simple." (expect the Analog Experience)
- "Optimize my digital detox experience for three nights with a total budget of €500. Show me a detailed dashboard." (expect UNPLUGGED PRO, budget 500)
- "I want maximum technological deprivation. Money is no object." (expect all eight services preselected)
- "Configure a quiet weekend for me with no Wi-Fi, actual paper books and absolutely nobody talking about AI." (expect `no-wifi`, `paper-books`, `no-ai-talk`, 2 nights)

## Deploy to Cloudflare Workers (free plan)

```bash
npm install
npx wrangler login      # opens the browser, log in to your Cloudflare account
npm run dev:worker      # optional: local test at http://127.0.0.1:8787/mcp
npm run deploy          # builds the UIs, type-checks, publishes the Worker
```

The URL appears in the output, e.g. `https://unplugged-resort.sylwia-lask.workers.dev/mcp`. Test it with `MCP_URL=<url> npm test`.
