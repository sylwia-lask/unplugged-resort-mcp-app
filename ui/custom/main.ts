import { detoxScore, formatEuro, SERVICES } from "../../shared/catalog";
import type { ServiceId } from "../../shared/catalog";
import { createSession } from "../shared/session";
import "./styles.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// The model can only pick from these lists. Anything else is ignored; no HTML or CSS ever comes from the model.
const THEMES = ["nature", "enterprise", "minimal"];
const DENSITIES = ["comfortable", "compact"];

const options = { showDetoxScore: true, showPriceBreakdown: true };

function applyOptions(config: unknown) {
  const c = (config ?? {}) as Record<string, unknown>;
  const pick = (value: unknown, allowed: string[], fallback: string) =>
    typeof value === "string" && allowed.includes(value) ? value : fallback;
  document.body.dataset.theme = pick(c.theme, THEMES, "nature");
  document.body.dataset.density = pick(c.density, DENSITIES, "comfortable");
  document.body.dataset.large = c.largeText === true ? "true" : "false";
  options.showDetoxScore = c.showDetoxScore !== false;
  options.showPriceBreakdown = c.showPriceBreakdown !== false;
  session.log("host", `UI options: ${document.body.dataset.theme}, ${document.body.dataset.density}, large=${document.body.dataset.large}, score=${options.showDetoxScore}, breakdown=${options.showPriceBreakdown}`);
  render();
}

function render() {
  const { state } = session;
  const quote = session.quote();

  for (const s of SERVICES) $<HTMLInputElement>(`svc-${s.id}`).checked = state.selectedServiceIds.includes(s.id);
  $("nights").textContent = String(state.nights);
  $("total").textContent = formatEuro(quote.total);

  $("score-box").hidden = !options.showDetoxScore;
  $("score").textContent = String(detoxScore(state.selectedServiceIds));

  const lines = $("lines");
  lines.hidden = !options.showPriceBreakdown;
  lines.replaceChildren(
    ...quote.lines.map((l) => {
      const li = document.createElement("li");
      const a = document.createElement("span");
      a.textContent = `${l.name} (${formatEuro(l.pricePerNight)} × ${quote.nights})`;
      const b = document.createElement("span");
      b.textContent = formatEuro(l.total);
      li.append(a, b);
      return li;
    }),
  );

  const note = $("budget-note");
  note.hidden = state.budget === undefined;
  if (state.budget !== undefined) {
    const diff = state.budget - quote.total;
    note.textContent = diff >= 0 ? `${formatEuro(diff)} left of your ${formatEuro(state.budget)} budget.` : `${formatEuro(-diff)} over your ${formatEuro(state.budget)} budget.`;
  }

  $<HTMLButtonElement>("book").disabled = state.busy;
  const c = state.confirmation;
  $("booking").hidden = !!c;
  $("confirmation").hidden = !c;
  if (c) {
    $("ref").textContent = c.reference;
    $("confirm-total").textContent = formatEuro(c.quote.total);
    $("confirm-message").textContent = c.message;
  }
}

const session = createSession({
  appName: "UNPLUGGED Configurable Booking",
  logEl: $("log"),
  render,
  // show_custom_booking arguments are { config: { ...options, nights, selectedServiceIds, budget } }
  inputToConfig: (args) => args?.config as Record<string, unknown> | undefined,
  // The server echoes the normalized options in structuredContent.config.
  onToolResult: (structured) => applyOptions(structured.config),
});

$("services").replaceChildren(
  ...SERVICES.map((s) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `svc-${s.id}`;
    input.addEventListener("change", () => session.actions.toggleService(s.id as ServiceId, input.checked));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = s.name;
    const price = document.createElement("span");
    price.textContent = `+${formatEuro(s.pricePerNight)}`;
    label.append(input, name, price);
    li.append(label);
    return li;
  }),
);

$("nights-dec").addEventListener("click", () => session.actions.setNights(session.state.nights - 1));
$("nights-inc").addEventListener("click", () => session.actions.setNights(session.state.nights + 1));
$("book").addEventListener("click", () => void session.book());
$("ask").addEventListener("click", () => void session.askAi());
$("again").addEventListener("click", () => session.actions.newBooking());

render();
session.connect();
