// Minimal end-to-end check of the running server over plain JSON-RPC. Usage: node scripts/smoke-test.mjs
// Start the server first (npm start). Exits with code 1 if any check fails.
const URL_ = process.env.MCP_URL ?? "http://localhost:3001/mcp";
let id = 0;
let failed = 0;

async function rpc(method, params = {}) {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  return JSON.parse(await r.text());
}
const call = (name, args) => rpc("tools/call", { name, arguments: args });

function check(label, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : "  " + detail}`);
}
// A call fails either as a JSON-RPC error or as a tool result with isError.
const rejected = (res) => !!res.error || res.result?.isError === true;

await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } });

const tools = (await rpc("tools/list")).result.tools;
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
console.log("tools:", Object.keys(byName).join(", "));
check("analog tool linked to analog UI", byName.show_analog_booking?._meta?.ui?.resourceUri === "ui://unplugged/analog.html");
check("advanced tool linked to dashboard UI", byName.show_advanced_booking?._meta?.ui?.resourceUri === "ui://unplugged/dashboard.html");
check("get_resort_services visible to model and app", byName.get_resort_services?._meta?.ui?.visibility?.join() === "model,app");
check("calculate_quote is app-only", byName.calculate_quote?._meta?.ui?.visibility?.join() === "app");
check("book_stay is app-only", byName.book_stay?._meta?.ui?.visibility?.join() === "app");

for (const uri of ["ui://unplugged/analog.html", "ui://unplugged/dashboard.html"]) {
  const c = (await rpc("resources/read", { uri })).result?.contents?.[0];
  check(`resource ${uri}`, c?.mimeType === "text/html;profile=mcp-app" && c.text.includes("<script"), JSON.stringify(c)?.slice(0, 100));
}

const svc = (await call("get_resort_services", {})).result;
check("get_resort_services returns 8 services", svc.structuredContent.services.length === 8);

const show = (await call("show_analog_booking", { nights: 3, selectedServiceIds: ["paper-books", "no-wifi"], budget: 500 })).result;
check("show_analog_booking normalizes args", JSON.stringify(show.structuredContent) === JSON.stringify({ ui: "analog", nights: 3, selectedServiceIds: ["no-wifi", "paper-books"], budget: 500 }), JSON.stringify(show.structuredContent));
const showDef = (await call("show_advanced_booking", {})).result;
check("show_advanced_booking defaults", showDef.structuredContent.nights === 2 && showDef.structuredContent.selectedServiceIds.length === 0);

const all = ["no-wifi", "paper-menu", "human-receptionist", "physical-key", "no-ai-talk", "analog-breakfast", "dumb-thermostat", "paper-books"];
const q = (await call("calculate_quote", { nights: 3, selectedServiceIds: all })).result;
check("quote all services, 3 nights = (79+130)*3 = 627", q.structuredContent.total === 627, JSON.stringify(q.structuredContent));
const q1 = (await call("calculate_quote", { nights: 1, selectedServiceIds: [] })).result;
check("quote base only = 79", q1.structuredContent.total === 79);

const b = (await call("book_stay", { nights: 2, selectedServiceIds: ["no-wifi"] })).result;
check("book_stay recomputes total (2*(79+15)=188) with reference", b.structuredContent.quote.total === 188 && /^UNP-[0-9A-F]{8}$/.test(b.structuredContent.reference), JSON.stringify(b.structuredContent));
check("book_stay ignores client-supplied price", (await call("book_stay", { nights: 1, selectedServiceIds: [], total: 1 })).result?.structuredContent?.quote?.total === 79);

check("nights 0 rejected", rejected(await call("book_stay", { nights: 0, selectedServiceIds: [] })));
check("nights 31 rejected", rejected(await call("book_stay", { nights: 31, selectedServiceIds: [] })));
check("nights 1.5 rejected", rejected(await call("book_stay", { nights: 1.5, selectedServiceIds: [] })));
check("unknown service rejected", rejected(await call("book_stay", { nights: 1, selectedServiceIds: ["jacuzzi"] })));
check("duplicate service rejected", rejected(await call("book_stay", { nights: 1, selectedServiceIds: ["no-wifi", "no-wifi"] })));
check("unknown service rejected in show_*", rejected(await call("show_analog_booking", { selectedServiceIds: ["jacuzzi"] })));
check("negative budget rejected", rejected(await call("show_advanced_booking", { budget: -5 })));

check("show_custom_booking linked to custom UI", byName.show_custom_booking?._meta?.ui?.resourceUri === "ui://unplugged/custom.html");
const custom = (await call("show_custom_booking", { config: { theme: "enterprise", largeText: true, nights: 4, selectedServiceIds: ["no-ai-talk"] } })).result;
check("show_custom_booking normalizes config", custom.structuredContent.config.theme === "enterprise" && custom.structuredContent.config.density === "comfortable" && custom.structuredContent.config.showDetoxScore === true && custom.structuredContent.nights === 4, JSON.stringify(custom.structuredContent));
check("invalid theme rejected", rejected(await call("show_custom_booking", { config: { theme: "<script>" } })));
check("unknown service rejected in custom", rejected(await call("show_custom_booking", { config: { selectedServiceIds: ["x"] } })));

const big = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(20000) });
check("oversized request rejected with 413", big.status === 413, String(big.status));

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
