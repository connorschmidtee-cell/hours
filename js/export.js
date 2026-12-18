/** CSV timesheets and JSON backup import/export. No DOM. */

import {
  DEFAULT_SETTINGS,
  ROUNDING_INCREMENTS,
  billableSummary,
  centsToFixed,
  compareEntriesAsc,
  entryCents,
  filterEntries,
  formatHours,
  modeLabel,
  normalizeHHMM,
  parseISODate,
  statusLabel,
  tithingOffset,
} from "./calc.js";

export const BACKUP_VERSION = 1;

function csvEscape(value) {
  const text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvLine(cells) {
  return cells.map(csvEscape).join(",");
}

function finiteNumber(value, field, { min = 0, max = Infinity } = {}) {
  const number = typeof value === "number" || (typeof value === "string" && String(value).trim() !== "")
    ? Number(value)
    : NaN;
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new Error(`Invalid ${field}.`);
  }
  return number;
}

function roundCentsDollars(value, field, bounds) {
  return Math.round(finiteNumber(value, field, bounds) * 100) / 100;
}

function reqText(value, field, max) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing ${field}.`);
  const text = value.trim();
  if (text.length > max) throw new Error(`${field} is too long.`);
  return text;
}

function optText(value, max) {
  if (value == null || value === "") return "";
  if (typeof value !== "string") throw new Error("Expected text.");
  const text = value.trim();
  if (text.length > max) throw new Error("Text is too long.");
  return text;
}

function reqId(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing ${field}.`);
  const id = value.trim();
  if (id.length > 80) throw new Error(`Invalid ${field}.`);
  return id;
}

function optTime(value) {
  if (value == null || value === "") return 0;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error("Invalid timestamp.");
  return number;
}

function reqTime(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`Invalid ${field}.`);
  return number;
}

function unique(items, label) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) throw new Error(`Duplicate ${label} id.`);
    seen.add(item.id);
  }
}

function validateClient(client) {
  if (!client || typeof client !== "object") throw new Error("Invalid client.");
  const name = reqText(client.name, "client name", 120);
  if (client.mode !== "billable" && client.mode !== "nonprofit") {
    throw new Error(`Invalid mode for ${name}.`);
  }
  return {
    id: reqId(client.id, "client id"),
    name,
    mode: client.mode,
    hourlyRate: roundCentsDollars(client.hourlyRate, `rate for ${name}`, { min: 0, max: 1000000 }),
    notes: optText(client.notes, 2000),
    archived: Boolean(client.archived),
    createdAt: optTime(client.createdAt),
    updatedAt: optTime(client.updatedAt),
  };
}

function validateEntry(entry) {
  if (!entry || typeof entry !== "object") throw new Error("Invalid entry.");
  if (entry.mode !== "billable" && entry.mode !== "nonprofit") throw new Error("Invalid entry mode.");
  const allowed = entry.mode === "billable" ? ["unbilled", "billed"] : ["uncredited", "credited"];
  let status = entry.status;
  if (status == null || status === "") status = allowed[0];
  if (!allowed.includes(status)) throw new Error("Invalid entry status.");
  const date = String(entry.date || "");
  if (!parseISODate(date)) throw new Error("Invalid entry date.");
  const minutes = Math.round(finiteNumber(entry.minutes, "duration", { min: 0, max: 525600 }) * 1000) / 1000;
  const start = entry.start ? normalizeHHMM(entry.start) : "";
  const end = entry.end ? normalizeHHMM(entry.end) : "";
  if (entry.start && !start) throw new Error("Invalid start time.");
  if (entry.end && !end) throw new Error("Invalid end time.");
  return {
    id: reqId(entry.id, "entry id"),
    clientId: reqId(entry.clientId, "entry client"),
    mode: entry.mode,
    date,
    start,
    end,
    minutes,
    task: optText(entry.task, 280),
    rate: roundCentsDollars(entry.rate, "entry rate", { min: 0, max: 1000000 }),
    status,
    source: entry.source === "timer" ? "timer" : "manual",
    createdAt: optTime(entry.createdAt),
    updatedAt: optTime(entry.updatedAt),
  };
}

function validateDonation(donation) {
  if (!donation || typeof donation !== "object") throw new Error("Invalid donation.");
  const date = String(donation.date || "");
  if (!parseISODate(date)) throw new Error("Invalid donation date.");
  return {
    id: reqId(donation.id, "donation id"),
    date,
    amount: roundCentsDollars(donation.amount, "donation amount", { min: 0, max: 100000000 }),
    note: optText(donation.note, 280),
    createdAt: optTime(donation.createdAt),
  };
}

function validateSettings(input) {
  const settings = input && typeof input === "object" ? input : {};
  if (settings.goalPeriod != null && settings.goalPeriod !== "monthly" && settings.goalPeriod !== "annual") {
    throw new Error("Invalid goal period.");
  }
  const rounding = settings.rounding == null ? 1 : Number(settings.rounding);
  if (!ROUNDING_INCREMENTS.includes(rounding)) throw new Error("Invalid rounding increment.");
  const theme = settings.theme == null ? "system" : settings.theme;
  if (theme !== "system" && theme !== "light" && theme !== "dark") throw new Error("Invalid theme.");
  return {
    id: "app",
    goalAmount: roundCentsDollars(settings.goalAmount ?? 0, "goal amount", { min: 0, max: 100000000 }),
    goalPeriod: settings.goalPeriod === "annual" ? "annual" : "monthly",
    rounding,
    theme,
  };
}

function validateTimer(timer) {
  if (timer == null) return null;
  if (typeof timer !== "object") throw new Error("Invalid timer.");
  if (timer.mode !== "billable" && timer.mode !== "nonprofit") throw new Error("Invalid timer mode.");
  return {
    id: "active",
    clientId: reqId(timer.clientId, "timer client"),
    task: optText(timer.task, 280),
    startedAt: reqTime(timer.startedAt, "timer start"),
    rate: roundCentsDollars(timer.rate, "timer rate", { min: 0, max: 1000000 }),
    mode: timer.mode,
  };
}

export function buildTimesheet({ entries, clients, donations, settings, start, end, clientId }) {
  const clientById = new Map((clients || []).map((client) => [client.id, client]));
  const filtered = filterEntries(entries, { start, end, clientId }).slice().sort(compareEntriesAsc);
  const rows = filtered.map((entry) => {
    const client = clientById.get(entry.clientId);
    return {
      date: entry.date,
      client: client ? client.name : "Unknown client",
      mode: modeLabel(entry.mode),
      task: entry.task || "",
      start: entry.start || "",
      end: entry.end || "",
      hours: formatHours(entry.minutes),
      rate: centsToFixed(Math.round(Number(entry.rate) * 100)),
      amount: centsToFixed(entryCents(entry.minutes, entry.rate)),
      status: statusLabel(entry.status),
    };
  });
  const billable = billableSummary(entries, { start, end, clientId });
  const nonprofitRows = filterEntries(entries, { start, end, clientId, mode: "nonprofit" });
  const nonprofitMinutes = nonprofitRows.reduce((sum, entry) => sum + (Number(entry.minutes) || 0), 0);
  const nonprofitCents = nonprofitRows.reduce((sum, entry) => sum + entryCents(entry.minutes, entry.rate), 0);
  const giving = tithingOffset({
    entries,
    donations,
    start,
    end,
    goalAmount: settings?.goalAmount || 0,
    goalPeriod: settings?.goalPeriod || "monthly",
  });
  const lines = [
    csvLine(["Date", "Client", "Mode", "Task", "Start", "End", "Hours", "Rate", "Amount", "Status"]),
    ...rows.map((row) => csvLine([
      row.date,
      row.client,
      row.mode,
      row.task,
      row.start,
      row.end,
      row.hours,
      row.rate,
      row.amount,
      row.status,
    ])),
    "",
    csvLine(["Timesheet summary", "Hours", "Amount"]),
    csvLine(["Billable total", formatHours(billable.minutes), centsToFixed(billable.totalCents)]),
    csvLine(["Unbilled", formatHours(billable.unbilledMinutes), centsToFixed(billable.unbilledCents)]),
    csvLine(["Billed", formatHours(billable.billedMinutes), centsToFixed(billable.billedCents)]),
    csvLine(["Nonprofit hours", formatHours(nonprofitMinutes), centsToFixed(nonprofitCents)]),
    "",
    csvLine(["Giving offset (all clients)", "Hours", "Amount"]),
    csvLine(["Time credited", formatHours(giving.minutes), centsToFixed(giving.creditedCents)]),
    csvLine(["Cash donated", "", centsToFixed(giving.cashCents)]),
    csvLine(["Period goal", "", centsToFixed(giving.goalCents)]),
    csvLine(["Remaining", "", centsToFixed(giving.remainingCents)]),
    csvLine(["Surplus", "", centsToFixed(giving.surplusCents)]),
    csvLine(["Remaining from time alone", "", centsToFixed(giving.timeRemainingCents)]),
    csvLine(["Surplus from time alone", "", centsToFixed(giving.timeSurplusCents)]),
  ];
  return { csv: `${lines.join("\r\n")}\r\n`, rows, billable, giving, nonprofitMinutes, nonprofitCents };
}

export function buildBackup(data, exportedAt = new Date().toISOString()) {
  return {
    app: "hours",
    version: BACKUP_VERSION,
    exportedAt,
    clients: data.clients || [],
    entries: data.entries || [],
    donations: data.donations || [],
    settings: data.settings || { ...DEFAULT_SETTINGS },
    timer: data.timer || null,
  };
}

export function serializeBackup(data, exportedAt) {
  return `${JSON.stringify(buildBackup(data, exportedAt), null, 2)}\n`;
}

export function parseBackup(input) {
  let data;
  try {
    data = typeof input === "string" ? JSON.parse(input) : input;
  } catch {
    throw new Error("Backup is not valid JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Backup must be a JSON object.");
  }
  if (data.app !== "hours") throw new Error("This file is not an Hours backup.");
  if (data.version !== BACKUP_VERSION) throw new Error("Unsupported backup version.");
  if (!Array.isArray(data.clients) || !Array.isArray(data.entries) || !Array.isArray(data.donations)) {
    throw new Error("Backup is missing clients, entries, or donations.");
  }
  const clients = data.clients.map(validateClient);
  const entries = data.entries.map(validateEntry);
  const donations = data.donations.map(validateDonation);
  unique(clients, "client");
  unique(entries, "entry");
  unique(donations, "donation");
  return {
    clients,
    entries,
    donations,
    settings: validateSettings(data.settings),
    timer: validateTimer(data.timer),
  };
}
