import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  BASE_PRICE_PER_NIGHT,
  calculateQuote,
  describeRequest,
  MAX_BUDGET,
  MAX_NIGHTS,
  MIN_NIGHTS,
  SERVICES,
  validateBudget,
  validateBookingRequest,
} from "../shared/catalog.js";
import type { BookingConfirmation } from "../shared/catalog.js";

// dist/server/server.js -> dist/ui/<name>/index.html (built by scripts/build-ui.mjs)
const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ui");

// ---------- UI resources: one single-file HTML per widget ----------
const ANALOG_URI = "ui://unplugged/analog.html";
const DASHBOARD_URI = "ui://unplugged/dashboard.html";
const CUSTOM_URI = "ui://unplugged/custom.html";

// ---------- Input schemas (shape and size bounds; business rules live in shared/catalog.ts) ----------
const nightsField = z.number().int().min(MIN_NIGHTS).max(MAX_NIGHTS);
const serviceIdsField = z.array(z.string().max(40)).max(SERVICES.length);
const budgetField = z.number().positive().max(MAX_BUDGET);

const showArgs = z.object({
  nights: nightsField.optional().describe(`Number of nights, ${MIN_NIGHTS}-${MAX_NIGHTS}. Defaults to 2.`),
  selectedServiceIds: serviceIdsField
    .optional()
    .describe(`Service IDs to preselect. Valid: ${SERVICES.map((s) => s.id).join(", ")}.`),
  budget: budgetField.optional().describe("Optional total budget in EUR, shown as a budget indicator."),
});

const bookingArgs = z.object({
  nights: nightsField.describe(`Number of nights, ${MIN_NIGHTS}-${MAX_NIGHTS}.`),
  selectedServiceIds: serviceIdsField.describe("Selected service IDs, no duplicates."),
});

// Bounded options for the configurable UI. Only these values exist; there is no free-form HTML or CSS.
const customArgs = z.object({
  config: z
    .object({
      theme: z.enum(["nature", "enterprise", "minimal"]).optional().describe("Visual theme. Default nature."),
      density: z.enum(["comfortable", "compact"]).optional().describe("Spacing. Default comfortable."),
      showDetoxScore: z.boolean().optional().describe("Show the Digital Detox Score. Default true."),
      showPriceBreakdown: z.boolean().optional().describe("Show the per-line price breakdown. Default true."),
      largeText: z.boolean().optional().describe("Use larger text for accessibility. Default false."),
      nights: nightsField.optional().describe("Number of nights, 1-30. Defaults to 2."),
      selectedServiceIds: serviceIdsField.optional().describe("Service IDs to preselect."),
      budget: budgetField.optional().describe("Optional total budget in EUR."),
    })
    .optional(),
});

function toolError(message: string) {
  return { isError: true as const, content: [{ type: "text" as const, text: message }] };
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "unplugged-resort", version: "1.0.0" });

  function registerUi(name: string, uri: string, dir: string) {
    registerAppResource(server, name, uri, { mimeType: RESOURCE_MIME_TYPE }, async () => {
      console.log(`[resource] read ${uri}`);
      const html = await readFile(path.join(UI_DIR, dir, "index.html"), "utf-8");
      return { contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html }] };
    });
  }
  registerUi("UNPLUGGED Analog Experience", ANALOG_URI, "analog");
  registerUi("UNPLUGGED PRO Dashboard", DASHBOARD_URI, "dashboard");
  registerUi("UNPLUGGED Configurable Booking", CUSTOM_URI, "custom");

  // Shared by both show_* tools. The result's structuredContent is what the widget receives
  // in app.ontoolresult, already validated and normalized.
  function showBooking(tool: string, ui: "analog" | "dashboard", args: z.infer<typeof showArgs>) {
    console.log(`[tool] ${tool}`, JSON.stringify(args));
    const request = validateBookingRequest({
      nights: args.nights ?? 2,
      selectedServiceIds: args.selectedServiceIds ?? [],
    });
    if (!request.ok) return toolError(request.error);
    const budget = validateBudget(args.budget);
    if (!budget.ok) return toolError(budget.error);

    return {
      content: [
        {
          type: "text" as const,
          text:
            `The ${ui === "analog" ? "Analog Experience" : "UNPLUGGED PRO dashboard"} is now shown to the user. ` +
            `Starting configuration: ${describeRequest(request.value, budget.value)}. ` +
            `The user can adjust it in the widget; do not repeat the form in text.`,
        },
      ],
      structuredContent: { ui, ...request.value, budget: budget.value },
    };
  }

  // 1. Model + UI: plain catalog lookup.
  registerAppTool(
    server,
    "get_resort_services",
    {
      title: "Get resort services",
      description:
        "Lists the optional services at UNPLUGGED Resort with prices per night and descriptions. " +
        `Base accommodation is €${BASE_PRICE_PER_NIGHT} per night.`,
      inputSchema: z.object({}),
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async () => {
      console.log("[tool] get_resort_services");
      return {
        content: [
          {
            type: "text",
            text:
              `Base: €${BASE_PRICE_PER_NIGHT}/night. Services (€/night): ` +
              SERVICES.map((s) => `${s.id} = ${s.name}, €${s.pricePerNight}`).join("; "),
          },
        ],
        structuredContent: { basePricePerNight: BASE_PRICE_PER_NIGHT, services: SERVICES },
      };
    },
  );

  // 2. Model-facing tool linked to the analog UI. The description is what the model reads to choose.
  registerAppTool(
    server,
    "show_analog_booking",
    {
      title: "Show Analog booking",
      description:
        "Shows the UNPLUGGED Analog Experience: a calm, simple booking form. Use it for users who prefer " +
        "simplicity, relaxation and a straightforward booking experience. Optionally preselect nights and services.",
      inputSchema: showArgs,
      _meta: { ui: { resourceUri: ANALOG_URI } },
    },
    async (args) => showBooking("show_analog_booking", "analog", args),
  );

  // 3. Model-facing tool linked to the dashboard UI.
  registerAppTool(
    server,
    "show_advanced_booking",
    {
      title: "Show UNPLUGGED PRO dashboard",
      description:
        "Shows UNPLUGGED PRO, a humorous technical dashboard with a Digital Detox Score, price breakdown and " +
        "budget indicator. Use it for users who want detailed metrics, budget optimization, advanced " +
        "configuration or a humorous technical experience. Optionally preselect nights, services and budget.",
      inputSchema: showArgs,
      _meta: { ui: { resourceUri: DASHBOARD_URI } },
    },
    async (args) => showBooking("show_advanced_booking", "dashboard", args),
  );

  // Optional: ONE generic UI, configured by the model through validated options
  // (instead of choosing between two predefined UIs).
  registerAppTool(
    server,
    "show_custom_booking",
    {
      title: "Show configurable booking",
      description:
        "Shows a booking widget tailored with validated options: theme (nature, enterprise, minimal), density, " +
        "large text, whether to show the Digital Detox Score and the price breakdown, plus preselected nights, " +
        "services and budget. Use it when the user asks for a specific look or accessibility need that the " +
        "Analog or PRO interfaces do not cover.",
      inputSchema: customArgs,
      _meta: { ui: { resourceUri: CUSTOM_URI } },
    },
    async (args) => {
      console.log("[tool] show_custom_booking", JSON.stringify(args));
      const c = args.config ?? {};
      const request = validateBookingRequest({ nights: c.nights ?? 2, selectedServiceIds: c.selectedServiceIds ?? [] });
      if (!request.ok) return toolError(request.error);
      const budget = validateBudget(c.budget);
      if (!budget.ok) return toolError(budget.error);
      const config = {
        theme: c.theme ?? "nature",
        density: c.density ?? "comfortable",
        showDetoxScore: c.showDetoxScore ?? true,
        showPriceBreakdown: c.showPriceBreakdown ?? true,
        largeText: c.largeText ?? false,
      };
      return {
        content: [
          {
            type: "text" as const,
            text:
              `The configurable booking widget is now shown (${JSON.stringify(config)}). ` +
              `Starting configuration: ${describeRequest(request.value, budget.value)}.`,
          },
        ],
        structuredContent: { ui: "custom", config, ...request.value, budget: budget.value },
      };
    },
  );

  // 4. UI-only: authoritative quote from the server catalog.
  registerAppTool(
    server,
    "calculate_quote",
    {
      title: "Calculate quote",
      description: "Server-side price breakdown. Called by the booking widgets, not by the model.",
      inputSchema: bookingArgs,
      _meta: { ui: { visibility: ["app"] } },
    },
    async (args) => {
      console.log("[tool] calculate_quote", JSON.stringify(args));
      const request = validateBookingRequest(args);
      if (!request.ok) return toolError(request.error);
      const quote = calculateQuote(request.value);
      return {
        content: [{ type: "text", text: `Total for ${quote.nights} night(s): €${quote.total}` }],
        structuredContent: { ...quote },
      };
    },
  );

  // 5. UI-only: simulated booking. The total is recalculated here; the client never sends a price.
  //    Nothing is stored, charged or sent anywhere.
  registerAppTool(
    server,
    "book_stay",
    {
      title: "Book stay",
      description: "Simulated reservation. Called by the booking widgets, not by the model.",
      inputSchema: bookingArgs,
      _meta: { ui: { visibility: ["app"] } },
    },
    async (args) => {
      console.log("[tool] book_stay", JSON.stringify(args));
      const request = validateBookingRequest(args);
      if (!request.ok) return toolError(request.error);
      const quote = calculateQuote(request.value);
      const confirmation: BookingConfirmation = {
        reference: `UNP-${randomUUID().slice(0, 8).toUpperCase()}`,
        quote,
        message: "Your escape is booked. We will not send you a push notification. (Fictional booking, nothing was charged.)",
      };
      return {
        content: [{ type: "text", text: `Booked ${confirmation.reference}: €${quote.total} for ${quote.nights} night(s).` }],
        structuredContent: { ...confirmation },
      };
    },
  );

  return server;
}
