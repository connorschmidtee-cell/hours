import * as calc from "./calc.js";
import * as db from "./db.js";
import * as backup from "./export.js";

const VIEWS = [
  { id: "today", label: "Today" },
  { id: "clients", label: "Clients" },
  { id: "summary", label: "Summary" },
  { id: "reports", label: "Reports" },
  { id: "settings", label: "Settings" },
];

const state = {
  view: "today",
  clients: [],
  entries: [],
  donations: [],
  settings: { ...calc.DEFAULT_SETTINGS },
  timer: null,
  summaryPreset: "this-month",
  customStart: "",
  customEnd: "",
  reportClientId: "",
  reportStart: "",
  reportEnd: "",
  clientQuery: "",
  showArchived: false,
};

let booted = false;
let ticking = false;
let toastTimer = 0;

function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "htmlFor") node.htmlFor = String(value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "value") node.value = value;
    else if (key === "checked") node.checked = true;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  appendAll(node, Array.isArray(children) ? children : [children]);
  if (props && props.value != null && tag === "select") node.value = props.value;
  return node;
}

function appendAll(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) appendAll(node, child);
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
}

function field(label, control, hint) {
  return el("div", { class: "field" }, [
    control.id ? el("label", { htmlFor: control.id }, label) : el("span", { class: "field-label" }, label),
    control,
    hint ? el("p", { class: "hint" }, hint) : null,
  ]);
}

function segment(name, options, current, onChange, label = name) {
  return el("div", { class: "seg", role: "radiogroup", "aria-label": label }, options.map((option) => (
    el("label", { class: "seg-item" }, [
      el("input", {
        type: "radio",
        name,
        value: option.value,
        checked: option.value === current,
        onchange: () => onChange?.(option.value),
      }),
      el("span", {}, option.label),
    ])
  )));
}

function viewHeader(title, subtitle) {
  return el("header", { class: "view-head" }, [
    el("h1", { id: "view-title", tabindex: "-1" }, title),
    subtitle ? el("p", { class: "lede" }, subtitle) : null,
  ]);
}

function buttonRow(children) {
  return el("div", { class: "button-row" }, children);
}

function toast(message) {
  const node = document.getElementById("toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, 3600);
}

function failForm(form, message) {
  let node = form.querySelector(".form-error");
  if (!node) {
    node = el("p", { class: "form-error", role: "alert" });
    form.prepend(node);
  }
  node.textContent = message;
}

function parseMoney(value) {
  const number = Number(String(value ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100) / 100;
}

function clientById(id) {
  return state.clients.find((client) => client.id === id) || null;
}

function byName(a, b) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function activeClients() {
  return state.clients.filter((client) => !client.archived).slice().sort(byName);
}

function currentView() {
  const id = location.hash.replace(/^#/, "");
  return VIEWS.some((view) => view.id === id) ? id : "today";
}

function storedTheme() {
  try {
    const value = localStorage.getItem("hours-theme");
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch {
    /* Private mode can block storage. The in-memory choice still applies. */
  }
  return null;
}

function resolvedTheme(theme) {
  if (theme === "light" || theme === "dark") return theme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  const choice = theme === "light" || theme === "dark" ? theme : "system";
  const resolved = resolvedTheme(choice);
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.setAttribute("data-theme-source", choice);
  try {
    localStorage.setItem("hours-theme", choice);
  } catch {
    /* Storage can be blocked. The choice still applies for this visit. */
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "dark" ? "#121411" : "#f3f1ea");
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === choice));
  });
}

async function setTheme(theme) {
  state.settings = { ...state.settings, theme };
  applyTheme(theme);
  if (!booted) return;
  try {
    await db.saveSettings(state.settings);
  } catch (error) {
    console.error(error);
    toast("Could not save the theme on this device.");
  }
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function openModal(node) {
  const dialog = document.getElementById("modal");
  dialog.replaceChildren(node);
  if (!dialog.open) dialog.showModal();
  dialog.querySelector("input, select, textarea")?.focus();
}

function closeModal() {
  const dialog = document.getElementById("modal");
  if (dialog?.open) dialog.close();
}

function modalHead(title) {
  return el("header", { class: "modal-head" }, [
    el("h2", {}, title),
    el("button", { type: "button", class: "icon-btn", onclick: closeModal, "aria-label": "Close" }, "×"),
  ]);
}

function modalActions(label, id) {
  return buttonRow([
    el("button", { type: "submit", class: "btn primary", id }, label),
    el("button", { type: "button", class: "btn ghost", onclick: closeModal }, "Cancel"),
  ]);
}

function elapsedText() {
  if (!state.timer) return "0:00:00";
  return calc.formatElapsed(Date.now() - state.timer.startedAt);
}

function roundedPreview() {
  const minutes = calc.timerLoggedMinutes(Date.now() - state.timer.startedAt, state.settings.rounding);
  return `Stop logs ${calc.formatHoursLong(minutes)} · ${calc.roundingLabel(state.settings.rounding)}`;
}

function startTicking() {
  if (ticking) return;
  ticking = true;
  setInterval(() => {
    if (!state.timer) return;
    const text = elapsedText();
    const live = document.getElementById("live-elapsed");
    if (live) live.textContent = text;
    const strip = document.getElementById("strip-elapsed");
    if (strip) strip.textContent = text;
    const preview = document.getElementById("live-rounded");
    if (preview) preview.textContent = roundedPreview();
  }, 250);
}

function updateTimerStrip() {
  const strip = document.getElementById("timer-strip");
  const show = Boolean(state.timer) && state.view !== "today";
  strip.hidden = !show;
  if (!show) {
    strip.replaceChildren();
    delete strip.dataset.clientId;
    return;
  }
  if (strip.dataset.clientId === state.timer.clientId && strip.querySelector("#strip-elapsed")) return;
  const client = clientById(state.timer.clientId);
  strip.dataset.clientId = state.timer.clientId;
  strip.replaceChildren(
    el("div", { class: "strip-copy" }, [
      el("strong", {}, "Timer running"),
      el("span", {}, client ? client.name : "Unknown client"),
      state.timer.task ? el("span", {}, state.timer.task) : null,
    ]),
    el("span", { id: "strip-elapsed", class: "strip-time" }, elapsedText()),
    el("button", { type: "button", class: "btn small strip-stop", id: "strip-stop", onclick: () => stopTimer() }, "Stop"),
  );
}

function updateChrome() {
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === state.view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const label = VIEWS.find((view) => view.id === state.view)?.label || "Hours";
  document.title = state.view === "today" ? "Hours" : `Hours · ${label}`;
  updateTimerStrip();
}

function render() {
  document.getElementById("main").replaceChildren(renderView());
  updateChrome();
}

function renderView() {
  if (state.view === "clients") return renderClients();
  if (state.view === "summary") return renderSummary();
  if (state.view === "reports") return renderReports();
  if (state.view === "settings") return renderSettings();
  return renderToday();
}

function roundingSelect(id) {
  const select = el("select", {
    id,
    "data-rounding": "true",
    onchange: async (event) => {
      const rounding = Number(event.target.value);
      state.settings = { ...state.settings, rounding };
      try {
        await db.saveSettings(state.settings);
      } catch (error) {
        console.error(error);
        toast("Could not save rounding on this device.");
        return;
      }
      const preview = document.getElementById("live-rounded");
      if (preview && state.timer) preview.textContent = roundedPreview();
      document.querySelectorAll("[data-rounding]").forEach((node) => {
        if (node !== event.target) node.value = String(rounding);
      });
    },
  }, calc.ROUNDING_INCREMENTS.map((value) => el("option", { value: String(value) }, calc.roundingLabel(value))));
  select.value = String(state.settings.rounding || 1);
  return select;
}

function renderToday() {
  return el("div", { class: "view", dataset: { view: "today" } }, [
    viewHeader("Today", calc.formatDateLabel(calc.todayISO())),
    timerCard(),
    manualCard(),
    recentEntries(),
  ]);
}

function timerCard() {
  if (state.timer) return runningTimerCard();
  const clients = activeClients();
  if (!clients.length) {
    return el("section", { class: "card timer-card" }, [
      el("h2", {}, "Timer"),
      el("p", { class: "empty" }, [
        "Add a client before starting the timer. ",
        el("a", { href: "#clients" }, "Add a client"),
      ]),
    ]);
  }
  return el("section", { class: "card timer-card" }, [
    el("h2", {}, "Timer"),
    el("form", { id: "timer-form", class: "stack", autocomplete: "off", onsubmit: onStartTimer }, [
      field("Client", el("select", { id: "timer-client", name: "clientId", required: true }, [
        el("option", { value: "" }, "Select a client"),
        ...clients.map((client) => el("option", { value: client.id }, `${client.name} · ${calc.modeLabel(client.mode)}`)),
      ])),
      field("Task", el("input", {
        id: "timer-task",
        name: "task",
        type: "text",
        maxlength: "280",
        placeholder: "What are you working on?",
      }), "Optional"),
      field("Round when stopped", roundingSelect("timer-rounding")),
      el("button", { type: "submit", class: "btn primary block", id: "start-timer" }, "Start"),
    ]),
  ]);
}

function runningTimerCard() {
  const timer = state.timer;
  const client = clientById(timer.clientId);
  return el("section", { class: "card timer-card is-running" }, [
    el("div", { class: "entry-top" }, [
      el("h2", {}, client ? client.name : "Unknown client"),
      el("span", { class: `chip ${timer.mode}` }, calc.modeLabel(timer.mode)),
    ]),
    timer.task ? el("p", {}, timer.task) : null,
    el("p", { id: "live-elapsed", class: "elapsed", role: "timer" }, elapsedText()),
    el("p", { id: "live-rounded", class: "muted" }, roundedPreview()),
    el("p", { class: "muted" }, `Started ${calc.formatTimeLabel(new Date(timer.startedAt))}`),
    field("Round when stopped", roundingSelect("timer-rounding")),
    buttonRow([
      el("button", { type: "button", class: "btn primary", id: "stop-timer", onclick: () => stopTimer() }, "Stop"),
      el("button", { type: "button", class: "btn ghost", id: "discard-timer", onclick: () => discardTimer() }, "Discard"),
    ]),
  ]);
}

async function onStartTimer(event) {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const client = state.clients.find((item) => item.id === data.get("clientId") && !item.archived);
  if (!client) {
    toast("Choose an active client.");
    return;
  }
  try {
    const existing = await db.getTimer();
    if (existing) {
      state.timer = existing;
      render();
      toast("A timer is already running.");
      return;
    }
    const timer = {
      id: "active",
      clientId: client.id,
      task: String(data.get("task") || "").trim(),
      startedAt: Date.now(),
      rate: client.hourlyRate,
      mode: client.mode,
    };
    await db.saveTimer(timer);
    state.timer = timer;
    render();
  } catch (error) {
    console.error(error);
    toast("Could not start the timer on this device.");
  }
}

async function stopTimer() {
  let timer;
  try {
    timer = await db.getTimer();
  } catch (error) {
    console.error(error);
    toast("Could not read the timer on this device.");
    return;
  }
  if (!timer) {
    state.timer = null;
    render();
    return;
  }
  const minutes = calc.timerLoggedMinutes(Date.now() - timer.startedAt, state.settings.rounding);
  if (!(minutes > 0)) {
    try { await db.clearTimer(); } catch (error) { console.error(error); }
    state.timer = null;
    render();
    toast("Timer discarded — no time elapsed.");
    return;
  }
  const started = new Date(timer.startedAt);
  const now = Date.now();
  const entry = {
    id: uid(),
    clientId: timer.clientId,
    mode: timer.mode,
    date: calc.todayISO(started),
    start: calc.formatHHMM(started),
    end: calc.formatHHMM(new Date()),
    minutes,
    task: timer.task || "",
    rate: timer.rate,
    status: timer.mode === "billable" ? "unbilled" : "uncredited",
    source: "timer",
    createdAt: now,
    updatedAt: now,
  };
  try {
    await db.saveEntry(entry);
    await db.clearTimer();
  } catch (error) {
    console.error(error);
    toast("Could not save the entry. The timer is still running.");
    return;
  }
  state.entries.push(entry);
  state.timer = null;
  render();
  toast(`Logged ${calc.formatHoursLong(minutes)}.`);
}

async function discardTimer() {
  if (!confirm("Discard the running timer without logging time?")) return;
  try {
    await db.clearTimer();
  } catch (error) {
    console.error(error);
    toast("Could not discard the timer on this device.");
    return;
  }
  state.timer = null;
  render();
  toast("Timer discarded.");
}

function manualCard() {
  const clients = activeClients();
  return el("section", { class: "card stack" }, [
    el("h2", {}, "Log time"),
    clients.length
      ? entryForm(null)
      : el("p", { class: "muted" }, "Add a client to log time."),
  ]);
}

function fillStatus(select, mode, current) {
  const options = mode === "nonprofit"
    ? [["uncredited", "Uncredited"], ["credited", "Credited"]]
    : [["unbilled", "Unbilled"], ["billed", "Billed"]];
  select.replaceChildren(...options.map(([value, label]) => el("option", { value }, label)));
  select.value = options.some(([value]) => value === current) ? current : options[0][0];
}

function entryForm(existing) {
  const clients = state.clients
    .filter((client) => !client.archived || client.id === existing?.clientId)
    .slice()
    .sort(byName);
  const initialClientId = existing?.clientId || clients[0]?.id || "";
  const initialClient = clientById(initialClientId);
  const initialMode = existing?.mode || initialClient?.mode || "billable";
  const clockMatches = Boolean(
    existing?.start && existing?.end && calc.minutesFromClockRange(existing.start, existing.end) === existing.minutes,
  );
  const capHours = existing ? Math.max(24, existing.minutes / 60) : 24;
  const date = el("input", {
    type: "date",
    id: existing ? "edit-entry-date" : "entry-date",
    name: "date",
    required: true,
    value: existing?.date || calc.todayISO(),
  });
  const client = el("select", {
    id: existing ? "edit-entry-client" : "entry-client",
    name: "clientId",
    required: true,
  }, clients.map((item) => el("option", { value: item.id }, `${item.name} · ${calc.modeLabel(item.mode)}`)));
  client.value = initialClientId;
  const hours = el("input", {
    type: "number",
    id: existing ? "edit-entry-hours" : "entry-hours",
    name: "hours",
    min: "0",
    max: String(Math.round(capHours * 100) / 100),
    step: "0.01",
    inputmode: "decimal",
    placeholder: "1.5",
    value: existing ? String(Math.round((existing.minutes / 60) * 10000) / 10000) : "",
  });
  const start = el("input", {
    type: "time",
    id: existing ? "edit-entry-start" : "entry-start",
    name: "start",
    step: "60",
    value: existing?.start || "",
  });
  const end = el("input", {
    type: "time",
    id: existing ? "edit-entry-end" : "entry-end",
    name: "end",
    step: "60",
    value: existing?.end || "",
  });
  const task = el("input", {
    type: "text",
    id: existing ? "edit-entry-task" : "entry-task",
    name: "task",
    maxlength: "280",
    placeholder: "Return prep, payroll, board meeting…",
    value: existing?.task || "",
  });
  const rate = el("input", {
    type: "number",
    id: existing ? "edit-entry-rate" : "entry-rate",
    name: "rate",
    min: "0",
    step: "0.01",
    inputmode: "decimal",
    required: true,
    value: (existing ? existing.rate : initialClient?.hourlyRate ?? 0).toFixed(2),
  });
  const status = el("select", { id: existing ? "edit-entry-status" : "entry-status", name: "status" });
  fillStatus(status, initialMode, existing?.status);
  const hoursWrap = el("div", {}, [field("Hours", hours)]);
  const clockWrap = el("div", { class: "split" }, [field("Start", start), field("End", end)]);

  function setDurationMode(mode) {
    const hoursMode = mode !== "clock";
    hoursWrap.hidden = !hoursMode;
    clockWrap.hidden = hoursMode;
    hours.required = hoursMode;
    start.required = !hoursMode;
    end.required = !hoursMode;
  }

  client.addEventListener("change", () => {
    const next = clientById(client.value);
    if (!next) return;
    if (rate.dataset.dirty !== "1") rate.value = next.hourlyRate.toFixed(2);
    fillStatus(status, next.mode, status.value);
  });
  rate.addEventListener("input", () => {
    rate.dataset.dirty = "1";
  });

  const form = el("form", {
    id: existing ? "edit-entry-form" : "entry-form",
    class: "stack",
    autocomplete: "off",
    onsubmit: (event) => saveEntry(event, existing),
  }, [
    existing ? modalHead("Edit entry") : null,
    field("Date", date),
    field("Client", client),
    el("div", { class: "field" }, [
      el("span", { class: "field-label" }, "Duration"),
      segment("durationMode", [
        { value: "hours", label: "Hours" },
        { value: "clock", label: "Start / end" },
      ], clockMatches ? "clock" : "hours", setDurationMode, "Duration"),
    ]),
    hoursWrap,
    clockWrap,
    field("Task", task),
    field("Hourly rate", rate, "Defaults to the client rate. Past entries keep the rate saved on them."),
    field("Status", status),
    existing
      ? modalActions("Save entry", "save-entry")
      : el("button", { type: "submit", class: "btn primary", id: "add-entry" }, "Add entry"),
  ]);
  setDurationMode(clockMatches ? "clock" : "hours");
  return form;
}

async function saveEntry(event, existing) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const client = clientById(String(data.get("clientId") || ""));
  if (!client) return failForm(form, "Choose a client.");
  const date = String(data.get("date") || "");
  if (!calc.parseISODate(date)) return failForm(form, "Choose a valid date.");
  let minutes;
  let start = "";
  let end = "";
  if (data.get("durationMode") === "clock") {
    start = calc.normalizeHHMM(data.get("start")) || "";
    end = calc.normalizeHHMM(data.get("end")) || "";
    minutes = calc.minutesFromClockRange(start, end);
    if (minutes == null) return failForm(form, "Enter a valid start and end time.");
  } else {
    minutes = calc.minutesFromHours(data.get("hours"));
    if (minutes == null) return failForm(form, "Enter hours as a number.");
    if (existing && minutes === existing.minutes) {
      start = existing.start || "";
      end = existing.end || "";
    }
  }
  if (!(minutes > 0)) return failForm(form, "Duration must be greater than zero.");
  const cap = (existing ? Math.max(24, existing.minutes / 60) : 24) * 60;
  if (minutes > cap + 0.001) return failForm(form, "Duration must be 24 hours or less.");
  const rate = parseMoney(data.get("rate"));
  if (rate == null) return failForm(form, "Enter a rate of zero or more.");
  const allowed = client.mode === "nonprofit" ? ["uncredited", "credited"] : ["unbilled", "billed"];
  let status = String(data.get("status") || "");
  if (!allowed.includes(status)) status = allowed[0];
  const now = Date.now();
  const entry = {
    id: existing?.id || uid(),
    clientId: client.id,
    mode: client.mode,
    date,
    start,
    end,
    minutes,
    task: String(data.get("task") || "").trim(),
    rate,
    status,
    source: existing?.source || "manual",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  try {
    await db.saveEntry(entry);
  } catch (error) {
    console.error(error);
    toast("Could not save the entry on this device.");
    return;
  }
  const index = state.entries.findIndex((item) => item.id === entry.id);
  if (index >= 0) state.entries[index] = entry;
  else state.entries.push(entry);
  closeModal();
  render();
  toast(existing ? "Entry updated." : "Entry added.");
}

function recentEntries() {
  const today = calc.todayISO();
  const sorted = state.entries.slice().sort((a, b) => calc.compareEntriesAsc(b, a));
  const todayEntries = sorted.filter((entry) => entry.date === today);
  const earlier = sorted.filter((entry) => entry.date !== today).slice(0, 20);
  return el("section", { class: "stack" }, [
    el("h2", {}, "Today’s entries"),
    todayEntries.length
      ? el("div", { class: "stack", id: "today-entries" }, todayEntries.map(entryRow))
      : el("p", { class: "empty" }, "No time logged today yet."),
    earlier.length ? el("h2", {}, "Recent") : null,
    earlier.length ? el("div", { class: "stack" }, earlier.map(entryRow)) : null,
    el("p", {}, el("a", { href: "#reports" }, "View and export all entries")),
  ]);
}

function nextStatus(entry) {
  if (entry.mode === "nonprofit") return entry.status === "credited" ? "uncredited" : "credited";
  return entry.status === "billed" ? "unbilled" : "billed";
}

function entryRow(entry) {
  const client = clientById(entry.clientId);
  const name = client ? client.name : "Unknown client";
  const upcoming = calc.statusLabel(nextStatus(entry));
  return el("article", { class: "entry" }, [
    el("div", { class: "entry-top" }, [
      el("div", {}, [
        el("h3", {}, name),
        el("p", { class: entry.task ? "entry-task" : "entry-task muted" }, entry.task || "No task note"),
      ]),
      el("button", {
        type: "button",
        class: `chip status ${entry.mode} ${entry.status}`,
        onclick: () => toggleStatus(entry),
        "aria-label": `Mark ${name} entry as ${upcoming}. Currently ${calc.statusLabel(entry.status)}.`,
      }, calc.statusLabel(entry.status)),
    ]),
    el("p", { class: "entry-meta" }, `${calc.formatDateLabel(entry.date)} · ${calc.formatHoursLong(entry.minutes)} · ${calc.formatMoneyFromCents(calc.entryCents(entry.minutes, entry.rate))}`),
    el("p", { class: "muted" }, [
      `${calc.formatMoneyFromCents(Math.round(entry.rate * 100))}/h`,
      entry.start && entry.end ? ` · ${entry.start}–${entry.end}` : "",
      entry.source === "timer" ? " · Timer" : "",
    ]),
    buttonRow([
      el("button", { type: "button", class: "btn ghost small", onclick: () => openModal(entryForm(entry)) }, "Edit"),
      el("button", { type: "button", class: "btn ghost small danger-text", onclick: () => removeEntry(entry) }, "Delete"),
    ]),
  ]);
}

async function toggleStatus(entry) {
  const updated = { ...entry, status: nextStatus(entry), updatedAt: Date.now() };
  try {
    await db.saveEntry(updated);
  } catch (error) {
    console.error(error);
    toast("Could not update the entry on this device.");
    return;
  }
  const index = state.entries.findIndex((item) => item.id === entry.id);
  if (index >= 0) state.entries[index] = updated;
  render();
}

async function removeEntry(entry) {
  const client = clientById(entry.clientId);
  const name = client ? client.name : "this client";
  if (!confirm(`Delete the ${calc.formatHoursLong(entry.minutes)} entry for ${name}?`)) return;
  try {
    await db.deleteEntry(entry.id);
  } catch (error) {
    console.error(error);
    toast("Could not delete the entry on this device.");
    return;
  }
  state.entries = state.entries.filter((item) => item.id !== entry.id);
  render();
  toast("Entry deleted.");
}

function visibleClients() {
  const query = state.clientQuery.trim().toLowerCase();
  return state.clients
    .filter((client) => state.showArchived || !client.archived)
    .filter((client) => !query || client.name.toLowerCase().includes(query) || (client.notes || "").toLowerCase().includes(query))
    .slice()
    .sort((a, b) => (a.archived === b.archived ? byName(a, b) : a.archived ? 1 : -1));
}

function renderClients() {
  return el("div", { class: "view", dataset: { view: "clients" } }, [
    viewHeader("Clients", "Billable work, and nonprofit or tithe time."),
    buttonRow([
      el("button", { type: "button", class: "btn primary", id: "add-client", onclick: () => openClientForm(null) }, "Add client"),
    ]),
    field("Search", el("input", {
      id: "client-search",
      type: "search",
      value: state.clientQuery,
      placeholder: "Filter by name or note",
      oninput: (event) => {
        state.clientQuery = event.target.value;
        paintClientList();
      },
    })),
    el("label", { class: "check" }, [
      el("input", {
        type: "checkbox",
        id: "show-archived",
        checked: state.showArchived,
        onchange: (event) => {
          state.showArchived = event.target.checked;
          paintClientList();
        },
      }),
      "Show archived",
    ]),
    el("div", { id: "client-list", class: "stack" }, clientCards(visibleClients())),
  ]);
}

function paintClientList() {
  const host = document.getElementById("client-list");
  if (!host) {
    render();
    return;
  }
  host.replaceChildren(...clientCards(visibleClients()));
}

function clientCards(list) {
  if (!list.length) {
    return [el("p", { class: "empty" }, state.clients.length ? "No clients match that filter." : "No clients yet. Add an accounting client or a nonprofit client.")];
  }
  return list.map(clientCard);
}

function clientCard(client) {
  const count = state.entries.filter((entry) => entry.clientId === client.id).length;
  return el("article", { class: "entry" }, [
    el("div", { class: "entry-top" }, [
      el("div", {}, [
        el("h3", {}, client.name),
        el("p", { class: "muted" }, `${calc.formatMoneyFromCents(Math.round(client.hourlyRate * 100))}/h · ${count} ${count === 1 ? "entry" : "entries"}`),
      ]),
      el("span", { class: `chip ${client.mode}` }, calc.modeLabel(client.mode)),
    ]),
    client.notes ? el("p", {}, client.notes) : null,
    client.archived ? el("p", { class: "muted" }, "Archived") : null,
    buttonRow([
      el("button", { type: "button", class: "btn ghost small", onclick: () => openClientForm(client) }, "Edit"),
      el("button", {
        type: "button",
        class: "btn ghost small",
        onclick: () => toggleArchive(client),
      }, client.archived ? "Restore" : "Archive"),
    ]),
  ]);
}

function openClientForm(client) {
  const name = el("input", { id: "client-name", name: "name", required: true, maxlength: "120", value: client?.name || "" });
  const rate = el("input", {
    id: "client-rate",
    name: "hourlyRate",
    type: "number",
    min: "0",
    step: "0.01",
    inputmode: "decimal",
    required: true,
    value: client ? client.hourlyRate.toFixed(2) : "",
    placeholder: "0.00",
  });
  const notes = el("textarea", { id: "client-notes", name: "notes", maxlength: "2000" });
  notes.value = client?.notes || "";
  openModal(el("form", {
    id: "client-form",
    class: "stack",
    autocomplete: "off",
    onsubmit: (event) => saveClient(event, client),
  }, [
    modalHead(client ? "Edit client" : "Add client"),
    field("Name", name),
    el("fieldset", { class: "field" }, [
      el("legend", {}, "Mode"),
      segment("mode", [
        { value: "billable", label: "Billable" },
        { value: "nonprofit", label: "Nonprofit / Tithe" },
      ], client?.mode || "billable", null, "Mode"),
    ]),
    field("Default hourly rate", rate),
    field("Notes", notes),
    el("p", { class: "hint" }, "Billable time can be marked unbilled or billed. Nonprofit time is valued toward your giving goal. Changing mode or rate does not rewrite past entries."),
    modalActions(client ? "Save client" : "Add client", "save-client"),
  ]));
}

async function saveClient(event, existing) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  if (!name) return failForm(form, "Enter a client name.");
  const rate = parseMoney(data.get("hourlyRate"));
  if (rate == null) return failForm(form, "Enter a rate of zero or more.");
  const now = Date.now();
  const client = {
    id: existing?.id || uid(),
    name,
    mode: data.get("mode") === "nonprofit" ? "nonprofit" : "billable",
    hourlyRate: rate,
    notes: String(data.get("notes") || "").trim(),
    archived: existing?.archived || false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  try {
    await db.saveClient(client);
  } catch (error) {
    console.error(error);
    toast("Could not save the client on this device.");
    return;
  }
  const index = state.clients.findIndex((item) => item.id === client.id);
  if (index >= 0) state.clients[index] = client;
  else state.clients.push(client);
  closeModal();
  render();
  toast(existing ? "Client updated." : "Client added.");
}

async function toggleArchive(client) {
  const next = { ...client, archived: !client.archived, updatedAt: Date.now() };
  const running = state.timer?.clientId === client.id;
  if (next.archived) {
    const warning = running
      ? `${client.name} has a running timer. Archive anyway? The timer can still be stopped.`
      : `Archive ${client.name}? They will be hidden from new entries. Past time stays in your reports.`;
    if (!confirm(warning)) return;
  }
  try {
    await db.saveClient(next);
  } catch (error) {
    console.error(error);
    toast("Could not update the client on this device.");
    return;
  }
  const index = state.clients.findIndex((item) => item.id === client.id);
  if (index >= 0) state.clients[index] = next;
  render();
  toast(next.archived ? "Client archived." : "Client restored.");
}

function summaryPeriod() {
  return calc.resolvePeriod(state.summaryPreset, calc.todayISO(), state.customStart, state.customEnd);
}

function summaryContents(period) {
  if (period.error) return el("p", { class: "form-error", role: "alert" }, period.error);
  return summaryBody(period);
}

function paintSummary() {
  const host = document.getElementById("summary-body");
  if (!host) {
    render();
    return;
  }
  host.replaceChildren(summaryContents(summaryPeriod()));
}

function renderSummary() {
  const period = summaryPeriod();
  return el("div", { class: "view", dataset: { view: "summary" } }, [
    viewHeader("Summary", "Billable totals and nonprofit time credited toward giving."),
    el("div", { class: "field" }, [
      el("span", { class: "field-label" }, "Period"),
      segment("summary-period", calc.PRESETS.map((preset) => ({ value: preset.id, label: preset.label })), state.summaryPreset, (value) => {
        state.summaryPreset = value;
        render();
      }, "Period"),
    ]),
    state.summaryPreset === "custom" ? el("div", { class: "split" }, [
      field("Start", el("input", {
        type: "date",
        id: "summary-start",
        value: state.customStart,
        onchange: (event) => {
          state.customStart = event.target.value;
          paintSummary();
        },
      })),
      field("End", el("input", {
        type: "date",
        id: "summary-end",
        value: state.customEnd,
        onchange: (event) => {
          state.customEnd = event.target.value;
          paintSummary();
        },
      })),
    ]) : null,
    el("div", { id: "summary-body" }, [summaryContents(period)]),
  ]);
}

function statGrid(items) {
  return el("div", { class: "stats" }, items.map(([label, value, id]) => el("div", { class: "stat" }, [
    el("span", { class: "stat-label" }, label),
    el("strong", { id, class: "stat-value" }, value),
  ])));
}

function summaryBody(period) {
  const billable = calc.billableSummary(state.entries, period);
  const giving = calc.tithingOffset({
    entries: state.entries,
    donations: state.donations,
    start: period.start,
    end: period.end,
    goalAmount: state.settings.goalAmount,
    goalPeriod: state.settings.goalPeriod,
  });
  const donations = state.donations
    .filter((donation) => donation.date >= period.start && donation.date <= period.end)
    .slice()
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
  const goalName = state.settings.goalPeriod === "annual" ? "Annual goal" : "Monthly goal";
  return el("div", { class: "stack" }, [
    el("p", { class: "muted", id: "summary-range" }, `${calc.formatDateShort(period.start)} – ${calc.formatDateShort(period.end)}`),
    el("section", { class: "card stack" }, [
      el("div", { class: "entry-top" }, [
        el("h2", {}, "Nonprofit / Tithe"),
        el("a", { href: "#settings" }, "Edit goal"),
      ]),
      el("p", { class: "hint" }, `${goalName} ${calc.formatMoneyFromCents(Math.round((Number(state.settings.goalAmount) || 0) * 100))}, scaled to this period.`),
      statGrid([
        ["Total nonprofit hours", calc.formatHoursLong(giving.minutes), "nonprofit-hours"],
        ["Credited time value", calc.formatMoneyFromCents(giving.creditedCents), "credited-value"],
        ["Period goal", giving.goalUnset ? "Not set" : calc.formatMoneyFromCents(giving.goalCents), "period-goal"],
        ["Cash donated", calc.formatMoneyFromCents(giving.cashCents), "cash-donated"],
        ["Remaining", giving.goalUnset ? "—" : calc.formatMoneyFromCents(giving.remainingCents), "remaining"],
        ["Surplus", giving.goalUnset ? "—" : calc.formatMoneyFromCents(giving.surplusCents), "surplus"],
      ]),
      givingMeter(giving),
      givingNote(giving),
      el("p", { class: "hint" }, `Marked credited ${calc.formatMoneyFromCents(giving.markedCents)} · Still open ${calc.formatMoneyFromCents(giving.openCents)}. Every nonprofit hour in the period counts toward the goal.`),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", {}, "Billable"),
      statGrid([
        ["Total hours", calc.formatHoursLong(billable.minutes), "billable-hours"],
        ["Billable total", calc.formatMoneyFromCents(billable.totalCents), "billable-total"],
        ["Unbilled", calc.formatMoneyFromCents(billable.unbilledCents), "unbilled-total"],
        ["Billed", calc.formatMoneyFromCents(billable.billedCents), "billed-total"],
      ]),
    ]),
    el("section", { class: "card stack" }, [
      el("div", { class: "entry-top" }, [
        el("h2", {}, "Cash donations"),
        el("button", { type: "button", class: "btn primary small", id: "add-donation", onclick: () => openDonationForm(null) }, "Log donation"),
      ]),
      donations.length
        ? el("div", { class: "stack", id: "donation-list" }, donations.map(donationRow))
        : el("p", { class: "empty" }, "No cash donations in this period."),
    ]),
  ]);
}

function givingMeter(giving) {
  if (giving.goalUnset || giving.goalCents <= 0) return null;
  const applied = giving.creditedCents + giving.cashCents;
  const pct = Math.max(0, Math.min(100, Math.round((applied / giving.goalCents) * 100)));
  return el("div", {
    class: "meter",
    role: "meter",
    "aria-label": "Goal covered by time and cash",
    "aria-valuemin": "0",
    "aria-valuemax": String(giving.goalCents),
    "aria-valuenow": String(Math.min(applied, giving.goalCents)),
  }, [el("span", { class: giving.surplusCents > 0 ? "is-surplus" : "", style: `width:${pct}%` })]);
}

function givingNote(giving) {
  if (giving.goalUnset) {
    return el("p", { id: "giving-note" }, "Set a monthly or annual donation goal in Settings to see what is still left after credited time and cash.");
  }
  const timeLine = giving.timeSurplusCents > 0
    ? `From time alone, the goal is met with ${calc.formatMoneyFromCents(giving.timeSurplusCents)} surplus.`
    : `From time alone, ${calc.formatMoneyFromCents(giving.timeRemainingCents)} of the goal is still uncovered (goal − time credited).`;
  const cashLine = giving.cashCents > 0
    ? ` Cash donated is ${calc.formatMoneyFromCents(giving.cashCents)}, so remaining after time and cash is ${calc.formatMoneyFromCents(giving.remainingCents)}.`
    : "";
  const surplusLine = giving.surplusCents > 0
    ? ` Combined surplus is ${calc.formatMoneyFromCents(giving.surplusCents)}.`
    : "";
  return el("p", { id: "giving-note" }, `${timeLine}${cashLine}${surplusLine}`);
}

function donationRow(donation) {
  return el("article", { class: "entry" }, [
    el("div", { class: "entry-top" }, [
      el("h3", {}, calc.formatMoneyFromCents(Math.round(donation.amount * 100))),
      el("p", { class: "muted" }, calc.formatDateLabel(donation.date)),
    ]),
    donation.note ? el("p", {}, donation.note) : null,
    buttonRow([
      el("button", { type: "button", class: "btn ghost small", onclick: () => openDonationForm(donation) }, "Edit"),
      el("button", { type: "button", class: "btn ghost small danger-text", onclick: () => removeDonation(donation) }, "Delete"),
    ]),
  ]);
}

function openDonationForm(donation) {
  const note = el("input", {
    id: "donation-note",
    name: "note",
    type: "text",
    maxlength: "280",
    value: donation?.note || "",
    placeholder: "Check, transfer, cash…",
  });
  openModal(el("form", {
    id: "donation-form",
    class: "stack",
    autocomplete: "off",
    onsubmit: (event) => saveDonation(event, donation),
  }, [
    modalHead(donation ? "Edit donation" : "Log donation"),
    field("Date", el("input", {
      type: "date",
      id: "donation-date",
      name: "date",
      required: true,
      value: donation?.date || calc.todayISO(),
    })),
    field("Amount", el("input", {
      type: "number",
      id: "donation-amount",
      name: "amount",
      min: "0.01",
      step: "0.01",
      inputmode: "decimal",
      required: true,
      value: donation ? donation.amount.toFixed(2) : "",
    })),
    field("Note", note),
    modalActions(donation ? "Save donation" : "Add donation", "save-donation"),
  ]));
}

async function saveDonation(event, existing) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const date = String(data.get("date") || "");
  if (!calc.parseISODate(date)) return failForm(form, "Choose a valid date.");
  const amount = parseMoney(data.get("amount"));
  if (!(amount > 0)) return failForm(form, "Enter a donation amount greater than zero.");
  const donation = {
    id: existing?.id || uid(),
    date,
    amount,
    note: String(data.get("note") || "").trim(),
    createdAt: existing?.createdAt || Date.now(),
  };
  try {
    await db.saveDonation(donation);
  } catch (error) {
    console.error(error);
    toast("Could not save the donation on this device.");
    return;
  }
  const index = state.donations.findIndex((item) => item.id === donation.id);
  if (index >= 0) state.donations[index] = donation;
  else state.donations.push(donation);
  closeModal();
  render();
  toast(existing ? "Donation updated." : "Donation logged.");
}

async function removeDonation(donation) {
  if (!confirm(`Delete the ${calc.formatMoneyFromCents(Math.round(donation.amount * 100))} donation?`)) return;
  try {
    await db.deleteDonation(donation.id);
  } catch (error) {
    console.error(error);
    toast("Could not delete the donation on this device.");
    return;
  }
  state.donations = state.donations.filter((item) => item.id !== donation.id);
  render();
  toast("Donation deleted.");
}

function reportFiltered() {
  const invalid = !calc.parseISODate(state.reportStart) || !calc.parseISODate(state.reportEnd) || state.reportStart > state.reportEnd;
  const filtered = invalid
    ? []
    : calc.filterEntries(state.entries, {
      start: state.reportStart,
      end: state.reportEnd,
      clientId: state.reportClientId,
    }).slice().sort(calc.compareEntriesAsc);
  return { invalid, filtered };
}

function reportResults(invalid, filtered) {
  return [
    invalid
      ? el("p", { class: "form-error" }, "Choose a valid date range.")
      : el("p", { class: "muted", id: "report-count" }, `${filtered.length} ${filtered.length === 1 ? "entry" : "entries"}`),
    invalid ? null : el("div", { class: "stack", id: "report-list" }, filtered.length ? filtered.map(entryRow) : [el("p", { class: "empty" }, "No entries in this range.")]),
  ];
}

function paintReports() {
  const host = document.getElementById("report-results");
  if (!host) {
    render();
    return;
  }
  const { invalid, filtered } = reportFiltered();
  host.replaceChildren(...reportResults(invalid, filtered).filter(Boolean));
}

function clientFilterSelect() {
  const select = el("select", {
    id: "report-client",
    onchange: (event) => {
      state.reportClientId = event.target.value;
      paintReports();
    },
  }, [
    el("option", { value: "" }, "All clients"),
    ...state.clients.slice().sort(byName).map((client) => (
      el("option", { value: client.id }, client.archived ? `${client.name} (archived)` : client.name)
    )),
  ]);
  select.value = state.reportClientId;
  return select;
}

function renderReports() {
  const { invalid, filtered } = reportFiltered();
  return el("div", { class: "view", dataset: { view: "reports" } }, [
    viewHeader("Reports", "Filter a timesheet, then export CSV or a full backup."),
    el("div", { class: "filters" }, [
      field("Client", clientFilterSelect()),
      field("Start", el("input", {
        type: "date",
        id: "report-start",
        value: state.reportStart,
        onchange: (event) => {
          state.reportStart = event.target.value;
          paintReports();
        },
      })),
      field("End", el("input", {
        type: "date",
        id: "report-end",
        value: state.reportEnd,
        onchange: (event) => {
          state.reportEnd = event.target.value;
          paintReports();
        },
      })),
    ]),
    buttonRow([
      el("button", { type: "button", class: "btn primary", id: "export-csv", onclick: exportCsv }, "Export CSV"),
      el("button", { type: "button", class: "btn ghost", id: "export-json", onclick: exportJson }, "Export backup"),
      importControl(),
    ]),
    el("div", { id: "report-results", class: "stack" }, reportResults(invalid, filtered)),
  ]);
}

function exportCsv() {
  if (!calc.parseISODate(state.reportStart) || !calc.parseISODate(state.reportEnd) || state.reportStart > state.reportEnd) {
    toast("Choose a valid date range first.");
    return;
  }
  const { csv } = backup.buildTimesheet({
    entries: state.entries,
    clients: state.clients,
    donations: state.donations,
    settings: state.settings,
    start: state.reportStart,
    end: state.reportEnd,
    clientId: state.reportClientId,
  });
  download(`hours-timesheet-${state.reportStart}-to-${state.reportEnd}.csv`, csv, "text/csv");
  toast("Timesheet downloaded.");
}

function exportJson() {
  const json = backup.serializeBackup({
    clients: state.clients,
    entries: state.entries,
    donations: state.donations,
    settings: state.settings,
    timer: state.timer,
  });
  download(`hours-backup-${calc.todayISO()}.json`, json, "application/json");
  toast("Backup downloaded.");
}

function importControl() {
  const input = el("input", {
    id: "import-file",
    type: "file",
    accept: "application/json,.json",
    hidden: true,
    onchange: onImportFile,
  });
  return el("span", { class: "import-wrap" }, [
    el("button", { type: "button", class: "btn ghost", id: "import-json", onclick: () => input.click() }, "Import backup"),
    input,
  ]);
}

async function onImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const data = backup.parseBackup(await file.text());
    const ok = confirm(`Replace all Hours data on this device with ${data.clients.length} clients, ${data.entries.length} entries, and ${data.donations.length} donations?`);
    if (!ok) return;
    await db.replaceAll(data);
    state.clients = data.clients;
    state.entries = data.entries;
    state.donations = data.donations;
    state.settings = data.settings;
    state.timer = data.timer;
    applyTheme(state.settings.theme);
    render();
    toast("Backup imported.");
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "Could not import that file.");
  }
}

function renderSettings() {
  return el("div", { class: "view", dataset: { view: "settings" } }, [
    viewHeader("Settings", "Goals, rounding, and the backup stored on this device."),
    el("form", { id: "goal-form", class: "card stack", autocomplete: "off", onsubmit: saveGoal }, [
      el("h2", {}, "Donation / tithing goal"),
      field("Target amount", el("input", {
        id: "goal-amount",
        name: "goalAmount",
        type: "number",
        min: "0",
        step: "0.01",
        inputmode: "decimal",
        required: true,
        value: Number(state.settings.goalAmount || 0).toFixed(2),
      })),
      el("fieldset", { class: "field" }, [
        el("legend", {}, "Target period"),
        segment("goalPeriod", [
          { value: "monthly", label: "Monthly" },
          { value: "annual", label: "Annual" },
        ], state.settings.goalPeriod || "monthly", null, "Target period"),
      ]),
      el("p", { class: "hint" }, "A monthly goal scales across the months in the summary period, and partial months are prorated by days. An annual goal is prorated by the days in each calendar year the period touches."),
      el("button", { type: "submit", class: "btn primary", id: "save-goal" }, "Save goal"),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", {}, "Timer rounding"),
      field("Round stopped timers to", roundingSelect("settings-rounding")),
      el("p", { class: "hint" }, "Nearest 1, 5, 6, or 15 minutes. A stop shorter than half an increment still keeps the real elapsed time."),
    ]),
    el("section", { class: "card stack" }, [
      el("h2", {}, "Backup"),
      el("p", { class: "hint" }, "Hours stores clients, entries, donations, the goal, and any running timer in this browser only. Importing a backup replaces what is on this device."),
      buttonRow([
        el("button", { type: "button", class: "btn primary", id: "export-json", onclick: exportJson }, "Export backup"),
        importControl(),
      ]),
    ]),
    el("section", { class: "card" }, [
      el("h2", {}, "On this device"),
      el("p", { class: "hint" }, "Nothing is uploaded. After the first load the app works offline, and a running timer keeps its start time if you close the browser."),
    ]),
  ]);
}

async function saveGoal(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const goalAmount = parseMoney(data.get("goalAmount"));
  if (goalAmount == null) return failForm(form, "Enter a goal of zero or more.");
  state.settings = {
    ...state.settings,
    goalAmount,
    goalPeriod: data.get("goalPeriod") === "annual" ? "annual" : "monthly",
  };
  try {
    await db.saveSettings(state.settings);
  } catch (error) {
    console.error(error);
    toast("Could not save the goal on this device.");
    return;
  }
  toast("Goal saved.");
}

function updateOnline() {
  const node = document.getElementById("offline");
  if (node) node.hidden = navigator.onLine;
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js", { scope: "./" }).then((registration) => {
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) {
          toast("A new version is ready. Reload to update this app.");
        }
      });
    });
  }).catch((error) => {
    console.error(error);
  });
}

function bindStaticEvents() {
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.addEventListener("click", () => setTheme(button.dataset.themeChoice));
  });
  const dialog = document.getElementById("modal");
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.replaceChildren());
  window.addEventListener("hashchange", () => {
    const next = currentView();
    if (!booted || next === state.view) return;
    state.view = next;
    render();
  });
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  window.addEventListener("pageshow", async (event) => {
    if (!booted || !event.persisted) return;
    try {
      state.timer = await db.getTimer();
    } catch (error) {
      console.error(error);
    }
    render();
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((state.settings.theme || "system") === "system") applyTheme("system");
  });
}

async function boot() {
  state.view = currentView();
  bindStaticEvents();
  try {
    const data = await db.loadAll();
    state.clients = data.clients;
    state.entries = data.entries;
    state.donations = data.donations;
    state.settings = { ...calc.DEFAULT_SETTINGS, ...(data.settings || {}) };
    const stored = storedTheme();
    if (stored && stored !== state.settings.theme) {
      state.settings.theme = stored;
      try {
        await db.saveSettings(state.settings);
      } catch (error) {
        console.error(error);
      }
    }
    state.timer = data.timer;
    const range = calc.rangesForPreset("this-month", calc.todayISO());
    state.reportStart = range.start;
    state.reportEnd = range.end;
    state.customStart = range.start;
    state.customEnd = range.end;
    booted = true;
    applyTheme(state.settings.theme);
    render();
    startTicking();
    registerSW();
    updateOnline();
  } catch (error) {
    console.error(error);
    document.getElementById("main").replaceChildren(
      el("h1", {}, "Hours"),
      el("p", { class: "form-error" }, "This browser could not open local storage. Hours keeps your data in IndexedDB on this device."),
    );
  }
}

boot();
