import { detoxScore, formatEuro, SERVICES } from "../../shared/catalog";
import type { ServiceId } from "../../shared/catalog";
import { createSession } from "../shared/session";
import "./styles.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function cell(text: string, className?: string) {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

// Draws the whole dashboard from session.state. Text is always set with textContent.
// Every metric below is plain arithmetic on the selection. No LLM is involved.
function render() {
  const { state } = session;
  const quote = session.quote();
  const score = detoxScore(state.selectedServiceIds);

  $("score").textContent = String(score);
  $("score-bar").style.width = `${score}%`;
  $("avoided").textContent = String(state.selectedServiceIds.length);
  $("avoided-of").textContent = ` / ${SERVICES.length}`;
  $("total").textContent = formatEuro(quote.total);
  $("total2").textContent = formatEuro(quote.total);
  $("nights").textContent = String(state.nights);

  const status = $("status");
  const maxed = score === 100;
  status.textContent = maxed ? "● MAXIMUM DEPRIVATION ACHIEVED" : "● DETOX OPTIMIZATION IN PROGRESS";
  status.classList.toggle("ok", maxed);

  // budget indicator
  const bar = $("budget-bar");
  const note = $("budget-note");
  if (state.budget === undefined) {
    bar.style.width = "0%";
    bar.classList.remove("over");
    note.textContent = "NO BUDGET CONSTRAINT SET";
  } else {
    const used = Math.round((quote.total / state.budget) * 100);
    bar.style.width = `${Math.min(100, used)}%`;
    bar.classList.toggle("over", used > 100);
    note.textContent = used > 100 ? `THREAT DETECTED: ${used}% OF BUDGET` : `BUDGET UTILIZATION: ${used}%`;
  }
  const budgetInput = $<HTMLInputElement>("budget");
  if (document.activeElement !== budgetInput) budgetInput.value = state.budget === undefined ? "" : String(state.budget);

  // suppression matrix: statuses only (rows are built once below)
  for (const s of SERVICES) {
    const on = state.selectedServiceIds.includes(s.id);
    $<HTMLInputElement>(`svc-${s.id}`).checked = on;
    const st = $(`st-${s.id}`);
    if (!on) {
      st.textContent = "THREAT DETECTED";
      st.className = "st threat";
    } else if (s.id === "human-receptionist") {
      st.textContent = "HUMAN INTERACTION ENABLED";
      st.className = "st human";
    } else {
      st.textContent = "SUPPRESSION ACTIVE";
      st.className = "st active";
    }
  }

  $("lines").replaceChildren(
    ...quote.lines.map((l) => {
      const tr = document.createElement("tr");
      tr.append(cell(l.name), cell(`${formatEuro(l.pricePerNight)} × ${quote.nights}`), cell(formatEuro(l.total)));
      return tr;
    }),
  );

  const book = $<HTMLButtonElement>("book");
  book.disabled = state.busy;
  book.textContent = state.busy ? "Executing..." : "Execute detox";

  const c = state.confirmation;
  $("booking").hidden = !!c;
  $("confirmation").hidden = !c;
  if (c) {
    $("ref").textContent = c.reference;
    $("confirm-message").textContent = c.message;
    $("confirm-lines").replaceChildren(
      ...[...c.quote.lines.map((l) => [l.name, formatEuro(l.total)]), ["TOTAL (server-verified)", formatEuro(c.quote.total)]].map(
        ([a, b]) => {
          const tr = document.createElement("tr");
          tr.append(cell(a), cell(b));
          return tr;
        },
      ),
    );
  }
}

const session = createSession({ appName: "UNPLUGGED PRO Dashboard", logEl: $("log"), render });

// ---------- build the suppression matrix once ----------
$("matrix").replaceChildren(
  ...SERVICES.map((s) => {
    const tr = document.createElement("tr");

    const toggle = document.createElement("td");
    const label = document.createElement("label");
    label.className = "switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `svc-${s.id}`;
    input.setAttribute("aria-label", `Suppress: ${s.avoids}`);
    input.addEventListener("change", () => session.actions.toggleService(s.id as ServiceId, input.checked));
    const slider = document.createElement("span");
    slider.className = "slider";
    label.append(input, slider);
    toggle.append(label);

    const status = cell("", "st");
    status.id = `st-${s.id}`;

    tr.append(toggle, cell(s.avoids), cell(s.name), cell(formatEuro(s.pricePerNight)), status);
    return tr;
  }),
);

$("nights-dec").addEventListener("click", () => session.actions.setNights(session.state.nights - 1));
$("nights-inc").addEventListener("click", () => session.actions.setNights(session.state.nights + 1));
$<HTMLInputElement>("budget").addEventListener("input", (e) => {
  const raw = (e.target as HTMLInputElement).value;
  session.actions.setBudget(raw === "" ? undefined : Number(raw));
});
$("max").addEventListener("click", () => session.actions.selectAll());
$("book").addEventListener("click", () => void session.book());
$("ask").addEventListener("click", () => void session.askAi());
$("again").addEventListener("click", () => session.actions.newBooking());
$("verify").addEventListener("click", async () => {
  const out = $("verify-result");
  out.textContent = "VERIFYING WITH SERVER...";
  const r = await session.verifyQuote();
  out.textContent = !r
    ? "VERIFICATION FAILED (SEE TELEMETRY)"
    : r.match
      ? `SERVER-VERIFIED: ${formatEuro(r.serverTotal)}`
      : `THREAT DETECTED: SERVER SAYS ${formatEuro(r.serverTotal)}`;
});

render();
session.connect();
