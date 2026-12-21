// Everything the widgets share: local booking state + the MCP Apps host communication.
// The UIs only draw; this file is where the protocol lives.
//
// LOCAL operations (toggle, nights, budget, price math) never leave the iframe.
// HOST operations go over postMessage to the host (JSON-RPC):
//   - ontoolinput / ontoolresult  host -> widget   (model-to-UI)
//   - callServerTool              widget -> host -> MCP server
//   - updateModelContext          widget -> host   (silent, used on the model's next turn)
//   - sendMessage                 widget -> host   (adds a user message, model answers now)
import { App } from "@modelcontextprotocol/ext-apps";
import {
  calculateQuote,
  describeRequest,
  formatEuro,
  MAX_NIGHTS,
  MIN_NIGHTS,
  SERVICE_IDS,
  validateBookingRequest,
  validateBudget,
} from "../../shared/catalog";
import type { BookingConfirmation, Quote, ServiceId } from "../../shared/catalog";

export type LogKind = "local" | "host" | "system" | "error";

export interface BookingState {
  nights: number;
  selectedServiceIds: ServiceId[];
  budget: number | undefined;
  confirmation: BookingConfirmation | undefined;
  busy: boolean;
}

const CONTEXT_DEBOUNCE_MS = 1200;

export function createSession(options: {
  appName: string;
  logEl: HTMLElement;
  /** Called after every state change; redraw the UI here. */
  render: () => void;
  /** Called with the raw structuredContent of the initial tool result (for UI-specific extras). */
  onToolResult?: (structured: Record<string, unknown>) => void;
  /** Maps raw tool arguments to the flat {nights, selectedServiceIds, budget} shape (default: identity). */
  inputToConfig?: (args: Record<string, unknown> | undefined) => Record<string, unknown> | undefined;
}) {
  const app = new App({ name: options.appName, version: "1.0.0" });
  const state: BookingState = {
    nights: 2,
    selectedServiceIds: [],
    budget: undefined,
    confirmation: undefined,
    busy: false,
  };

  // ---------- Activity log ----------
  function log(kind: LogKind, message: string) {
    const li = document.createElement("li");
    li.className = kind;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = kind.toUpperCase();
    li.append(tag, message); // text nodes only, never innerHTML
    options.logEl.append(li);
    while (options.logEl.children.length > 60) options.logEl.firstElementChild?.remove();
    options.logEl.scrollTop = options.logEl.scrollHeight;
  }

  const quote = (): Quote => calculateQuote(state);
  const summary = () => describeRequest(state, state.budget);

  // ---------- Local state changes (no host, no server, no LLM) ----------
  function changed(what: string, debounce = false) {
    log("local", `${what} -> ${formatEuro(quote().total)} (computed in this iframe)`);
    options.render();
    // Toggles and night changes overwrite the model context immediately; only
    // typed input (the budget field) waits for the debounce timer.
    if (debounce) {
      scheduleContextSync();
    } else {
      cancelScheduledContextSync();
      void syncContext();
    }
  }

  const actions = {
    toggleService(id: ServiceId, on: boolean) {
      const set = new Set(state.selectedServiceIds);
      if (on) set.add(id);
      else set.delete(id);
      state.selectedServiceIds = SERVICE_IDS.filter((s) => set.has(s));
      changed(`${on ? "selected" : "removed"} ${id}`);
    },
    setNights(nights: number) {
      state.nights = Math.min(MAX_NIGHTS, Math.max(MIN_NIGHTS, Math.round(nights) || MIN_NIGHTS));
      changed(`nights = ${state.nights}`);
    },
    setBudget(budget: number | undefined) {
      const v = validateBudget(budget);
      state.budget = v.ok ? v.value : undefined;
      changed(`budget = ${state.budget ?? "none"}`, true);
    },
    selectAll() {
      state.selectedServiceIds = [...SERVICE_IDS];
      changed("selected all services");
    },
    newBooking() {
      state.confirmation = undefined;
      options.render();
    },
  };

  // ---------- Model -> UI ----------
  // Applies tool arguments / results from the host. Validated with the same rules as the server.
  function applyConfig(raw: Record<string, unknown> | undefined, source: string) {
    if (!raw) return;
    const req = validateBookingRequest({
      nights: raw.nights ?? state.nights,
      selectedServiceIds: raw.selectedServiceIds ?? state.selectedServiceIds,
    });
    if (!req.ok) {
      log("error", `${source}: ignored invalid configuration (${req.error})`);
      return;
    }
    const budget = validateBudget(raw.budget);
    state.nights = req.value.nights;
    state.selectedServiceIds = req.value.selectedServiceIds;
    if (budget.ok && budget.value !== undefined) state.budget = budget.value;
    log("host", `${source}: ${summary()}`);
    options.render();
  }

  app.ontoolinput = (params) =>
    applyConfig(options.inputToConfig ? options.inputToConfig(params.arguments) : params.arguments, "tool input from model");
  app.ontoolresult = (result) => {
    const structured = result.structuredContent as Record<string, unknown> | undefined;
    applyConfig(structured, "tool result from server");
    if (structured) options.onToolResult?.(structured);
  };
  app.onerror = (e) => log("error", `protocol error: ${String(e)}`);

  // ---------- UI -> model context (silent) ----------
  // Debounced only for typed input, immediate for discrete changes, and skipped when the text did
  // not change. Replaces the previous context from this widget.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = "";
  let pendingContext: string | undefined;
  let draining: Promise<void> | undefined;
  let warnedNoContext = false;

  function cancelScheduledContextSync() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function scheduleContextSync() {
    cancelScheduledContextSync();
    timer = setTimeout(() => {
      timer = undefined;
      void syncContext();
    }, CONTEXT_DEBOUNCE_MS);
  }

  // Serialize updates and always send the latest text. Updating lastSent only
  // after the request resolves used to let a quick on/off/on toggling skip the
  // final state while an older update was still in flight.
  function syncContext(text = `User is configuring a stay at UNPLUGGED Resort: ${summary()}.`): Promise<void> {
    pendingContext = text;
    if (!draining) {
      draining = drainContext().finally(() => {
        draining = undefined;
      });
    }
    return draining;
  }

  async function drainContext(): Promise<void> {
    while (pendingContext !== undefined) {
      const text = pendingContext;
      pendingContext = undefined;
      if (text === lastSent) continue;
      if (!app.getHostCapabilities()?.updateModelContext) {
        if (!warnedNoContext) log("error", "host does not support updateModelContext; skipping context sync");
        warnedNoContext = true;
        continue;
      }
      try {
        await app.updateModelContext({ content: [{ type: "text", text }] });
        lastSent = text;
        log("host", `updateModelContext: "${text}" (no model response requested)`);
      } catch (e) {
        log("error", `updateModelContext failed: ${String(e)}`);
      }
    }
  }

  // ---------- UI -> MCP server (through the host) ----------
  async function callTool(name: string, args: Record<string, unknown>) {
    if (!app.getHostCapabilities()?.serverTools) throw new Error("host cannot proxy tool calls (serverTools)");
    log("host", `tools/call ${name} ${JSON.stringify(args)}`);
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) {
      const text = result.content?.find((c) => c.type === "text");
      throw new Error(text && "text" in text ? text.text : "tool returned an error");
    }
    return result.structuredContent as Record<string, unknown>;
  }

  const requestArgs = () => ({ nights: state.nights, selectedServiceIds: state.selectedServiceIds });

  async function book() {
    if (state.busy) return;
    state.busy = true;
    options.render();
    try {
      const r = (await callTool("book_stay", requestArgs())) as unknown as BookingConfirmation;
      if (typeof r?.reference !== "string" || typeof r.quote?.total !== "number") throw new Error("unexpected response");
      state.confirmation = r;
      log("host", `book_stay -> ${r.reference}, server total ${formatEuro(r.quote.total)}`);
      await syncContext(`User booked stay ${r.reference} at UNPLUGGED Resort: ${summary()}.`);
    } catch (e) {
      log("error", `booking failed: ${String(e)}`);
    } finally {
      state.busy = false;
      options.render();
    }
  }

  /** Asks the server for the authoritative total and compares it with the local one. */
  async function verifyQuote(): Promise<{ serverTotal: number; match: boolean } | undefined> {
    try {
      const r = (await callTool("calculate_quote", requestArgs())) as unknown as Quote;
      if (typeof r?.total !== "number") throw new Error("unexpected response");
      const match = r.total === quote().total;
      log("host", `calculate_quote -> server ${formatEuro(r.total)} ${match ? "matches" : "DIFFERS from"} local ${formatEuro(quote().total)}`);
      return { serverTotal: r.total, match };
    } catch (e) {
      log("error", `calculate_quote failed: ${String(e)}`);
      return undefined;
    }
  }

  // ---------- UI -> model (visible message, triggers an answer) ----------
  async function askAi() {
    if (!app.getHostCapabilities()?.message) {
      log("error", "host does not support sendMessage");
      return;
    }
    const text =
      `I am configuring a stay at UNPLUGGED Resort: ${summary()}. ` +
      (state.budget !== undefined ? "" : "I have not set a budget. ") +
      "Please suggest how to optimize my stay (budget, services, number of nights).";
    try {
      log("host", `sendMessage: "${text}"`);
      const r = await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      if (r.isError) log("error", "host rejected the message");
    } catch (e) {
      log("error", `sendMessage failed: ${String(e)}`);
    }
  }

  // ---------- Connect ----------
  app.onteardown = async () => {
    clearTimeout(timer);
    return {};
  };

  function connect() {
    log("system", "connecting to host...");
    // Handlers above are registered before connect() so the initial tool result is not missed.
    app
      .connect()
      .then(() => {
        const c = app.getHostCapabilities();
        log(
          "system",
          `connected. serverTools=${!!c?.serverTools} updateModelContext=${!!c?.updateModelContext} message=${!!c?.message}`,
        );
      })
      .catch((e) => log("error", `connect failed: ${String(e)}`));
  }

  return { state, quote, actions, log, connect, book, verifyQuote, askAi };
}

export type Session = ReturnType<typeof createSession>;
