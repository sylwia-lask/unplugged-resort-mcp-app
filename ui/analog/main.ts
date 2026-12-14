import { BASE_PRICE_PER_NIGHT, formatEuro, SERVICES } from "../../shared/catalog";
import type { ServiceId } from "../../shared/catalog";
import { createSession } from "../shared/session";
import "./styles.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Draws the whole widget from session.state. Text is always set with textContent, never innerHTML.
function render() {
  const { state } = session;
  const quote = session.quote();

  // service checkboxes (created once, then only updated)
  for (const s of SERVICES) {
    $<HTMLInputElement>(`svc-${s.id}`).checked = state.selectedServiceIds.includes(s.id);
  }
  $("nights").textContent = String(state.nights);

  const lines = $("lines");
  lines.replaceChildren(
    ...quote.lines.map((l) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = `${l.name} (${formatEuro(l.pricePerNight)} × ${quote.nights})`;
      const price = document.createElement("span");
      price.textContent = formatEuro(l.total);
      li.append(name, price);
      return li;
    }),
  );
  $("total").textContent = formatEuro(quote.total);

  const note = $("budget-note");
  note.hidden = state.budget === undefined;
  if (state.budget !== undefined) {
    const diff = state.budget - quote.total;
    note.textContent =
      diff >= 0 ? `${formatEuro(diff)} left of your ${formatEuro(state.budget)} budget.` : `${formatEuro(-diff)} over your ${formatEuro(state.budget)} budget.`;
    note.classList.toggle("over", diff < 0);
  }

  $<HTMLButtonElement>("book").disabled = state.busy;
  $<HTMLButtonElement>("book").textContent = state.busy ? "Booking..." : "Book my escape";

  // confirmation replaces the form
  const c = state.confirmation;
  $("booking").hidden = !!c;
  $("confirmation").hidden = !c;
  if (c) {
    $("ref").textContent = c.reference;
    $("confirm-total").textContent = formatEuro(c.quote.total);
    $("confirm-message").textContent = c.message;
    $("confirm-lines").replaceChildren(
      ...c.quote.lines.map((l) => {
        const li = document.createElement("li");
        li.textContent = `${l.name}: ${formatEuro(l.total)}`;
        return li;
      }),
    );
  }
}

const session = createSession({ appName: "UNPLUGGED Analog Experience", logEl: $("log"), render });

// ---------- build the service list once ----------
$("services").replaceChildren(
  ...SERVICES.map((s) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `svc-${s.id}`;
    input.addEventListener("change", () => session.actions.toggleService(s.id as ServiceId, input.checked));

    const text = document.createElement("span");
    text.className = "svc-text";
    const name = document.createElement("strong");
    name.textContent = s.name;
    const desc = document.createElement("small");
    desc.textContent = s.description;
    text.append(name, desc);

    const price = document.createElement("span");
    price.className = "svc-price";
    price.textContent = `+${formatEuro(s.pricePerNight)}`;

    label.append(input, text, price);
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
session.log("system", `base price ${formatEuro(BASE_PRICE_PER_NIGHT)} per night`);
session.connect();
