// Shared by the server AND all UIs. Pure data + pure functions, no Node or DOM APIs.
// All data is fictional.

export const BASE_PRICE_PER_NIGHT = 79; // EUR
export const MIN_NIGHTS = 1;
export const MAX_NIGHTS = 30;
export const MAX_BUDGET = 100_000;

export interface Service {
  id: string;
  name: string;
  pricePerNight: number; // EUR
  description: string;
  /** The technology this service helps you avoid (used by the PRO dashboard). */
  avoids: string;
}

export const SERVICES = [
  { id: "no-wifi", name: "No Wi-Fi", pricePerNight: 15, avoids: "Wi-Fi", description: "We turned it off. We also hid the router." },
  { id: "paper-menu", name: "Printed restaurant menu", pricePerNight: 10, avoids: "QR-code menus", description: "A menu you can spill soup on." },
  { id: "human-receptionist", name: "Real human receptionist", pricePerNight: 25, avoids: "Self check-in kiosks", description: "Someone says good morning. Out loud." },
  { id: "physical-key", name: "Physical room key", pricePerNight: 5, avoids: "Keycards and phone unlock", description: "Heavy, metal, easy to lose. Wonderful." },
  { id: "no-ai-talk", name: "Nobody mentions AI", pricePerNight: 50, avoids: "AI small talk", description: "Staff are trained to change the subject. (Yes, we know.)" },
  { id: "analog-breakfast", name: "Breakfast without a QR code", pricePerNight: 12, avoids: "QR-code breakfast", description: "Eggs arrive without scanning anything." },
  { id: "dumb-thermostat", name: "Thermostat with actual buttons", pricePerNight: 8, avoids: "Smart thermostats", description: "Push up for warmer. That is the whole feature." },
  { id: "paper-books", name: "Actual paper books", pricePerNight: 5, avoids: "E-readers", description: "No battery. No updates. Occasionally a coffee ring." },
] as const satisfies readonly Service[];

export type ServiceId = (typeof SERVICES)[number]["id"];
export const SERVICE_IDS: readonly ServiceId[] = SERVICES.map((s) => s.id);

// ---------- Domain types ----------

export interface BookingRequest {
  nights: number;
  selectedServiceIds: ServiceId[];
}

export interface QuoteLine {
  id: ServiceId | "base";
  name: string;
  pricePerNight: number;
  total: number;
}

export interface Quote {
  nights: number;
  lines: QuoteLine[];
  pricePerNight: number;
  total: number;
}

export interface BookingConfirmation {
  reference: string;
  quote: Quote;
  message: string;
}

// ---------- Validation ----------

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * The single source of truth for input rules. The server runs it on every tool call.
 * The UIs run the same function, but the server never trusts the UI's result.
 * Returns the service IDs in catalog order so results are deterministic.
 */
export function validateBookingRequest(input: {
  nights: unknown;
  selectedServiceIds: unknown;
}): Validation<BookingRequest> {
  const { nights, selectedServiceIds } = input;

  if (typeof nights !== "number" || !Number.isInteger(nights) || nights < MIN_NIGHTS || nights > MAX_NIGHTS) {
    return { ok: false, error: `nights must be a whole number from ${MIN_NIGHTS} to ${MAX_NIGHTS}.` };
  }
  if (!Array.isArray(selectedServiceIds) || selectedServiceIds.length > SERVICES.length) {
    return { ok: false, error: `selectedServiceIds must be an array of at most ${SERVICES.length} service IDs.` };
  }

  const seen = new Set<string>();
  for (const id of selectedServiceIds) {
    if (typeof id !== "string" || !(SERVICE_IDS as readonly string[]).includes(id)) {
      return { ok: false, error: `Unknown service ID: ${JSON.stringify(id)}. Valid IDs: ${SERVICE_IDS.join(", ")}.` };
    }
    if (seen.has(id)) return { ok: false, error: `Duplicate service ID: ${id}.` };
    seen.add(id);
  }

  return { ok: true, value: { nights, selectedServiceIds: SERVICE_IDS.filter((id) => seen.has(id)) } };
}

export function validateBudget(budget: unknown): Validation<number | undefined> {
  if (budget === undefined || budget === null) return { ok: true, value: undefined };
  if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0 || budget > MAX_BUDGET) {
    return { ok: false, error: `budget must be a number above 0 and at most ${MAX_BUDGET}.` };
  }
  return { ok: true, value: budget };
}

// ---------- Pricing and metrics (pure, deterministic, no LLM) ----------

export function calculateQuote({ nights, selectedServiceIds }: BookingRequest): Quote {
  const lines: QuoteLine[] = [
    { id: "base", name: "Accommodation", pricePerNight: BASE_PRICE_PER_NIGHT, total: BASE_PRICE_PER_NIGHT * nights },
    ...SERVICES.filter((s) => (selectedServiceIds as readonly string[]).includes(s.id)).map((s) => ({
      id: s.id,
      name: s.name,
      pricePerNight: s.pricePerNight,
      total: s.pricePerNight * nights,
    })),
  ];
  return {
    nights,
    lines,
    pricePerNight: lines.reduce((sum, l) => sum + l.pricePerNight, 0),
    total: lines.reduce((sum, l) => sum + l.total, 0),
  };
}

/** Digital Detox Score: percentage of catalog services selected, 0 to 100. */
export function detoxScore(selectedServiceIds: readonly string[]): number {
  return Math.round((selectedServiceIds.length / SERVICES.length) * 100);
}

export function formatEuro(amount: number): string {
  return `€${amount.toLocaleString("en-US")}`;
}

/** One-line summary used for model context and messages. */
export function describeRequest(req: BookingRequest, budget?: number): string {
  const q = calculateQuote(req);
  const names = req.selectedServiceIds.map((id) => SERVICES.find((s) => s.id === id)!.name);
  return (
    `${req.nights} night(s), services: ${names.length ? names.join(", ") : "none"}, ` +
    `total ${formatEuro(q.total)}` +
    (budget !== undefined ? `, budget ${formatEuro(budget)}` : "")
  );
}
