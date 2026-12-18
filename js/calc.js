/** Pure time, money, and period math for Hours. No DOM or storage. */

export const ROUNDING_INCREMENTS = [1, 5, 6, 15];

export const DEFAULT_SETTINGS = {
  id: "app",
  goalAmount: 0,
  goalPeriod: "monthly",
  rounding: 1,
  theme: "system",
};

export const PRESETS = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "quarter", label: "Quarter" },
  { id: "ytd", label: "Year to date" },
  { id: "custom", label: "Custom" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_LABELS = {
  unbilled: "Unbilled",
  billed: "Billed",
  uncredited: "Uncredited",
  credited: "Credited",
};

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}

export function isoDate(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseISODate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { y: year, m: month, d: day };
}

export function todayISO(date = new Date()) {
  return isoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function formatDateShort(iso) {
  const parts = parseISODate(iso);
  if (!parts) return String(iso || "");
  return `${MONTHS[parts.m - 1]} ${parts.d}, ${parts.y}`;
}

export function formatDateLabel(iso) {
  const parts = parseISODate(iso);
  if (!parts) return String(iso || "");
  const weekday = WEEKDAYS[new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).getUTCDay()];
  return `${weekday}, ${MONTHS[parts.m - 1]} ${parts.d}, ${parts.y}`;
}

export function formatHHMM(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatTimeLabel(date) {
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const suffix = hours >= 12 ? "PM" : "AM";
  hours %= 12;
  if (hours === 0) hours = 12;
  return `${hours}:${minutes} ${suffix}`;
}

export function inclusiveDays(start, end) {
  const from = parseISODate(start);
  const to = parseISODate(end);
  if (!from || !to) return 0;
  const utc = (parts) => Date.UTC(parts.y, parts.m - 1, parts.d);
  return Math.round((utc(to) - utc(from)) / 86400000) + 1;
}

function addMonths(year, month, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { y: Math.floor(index / 12), m: (index % 12) + 1 };
}

export function rangesForPreset(preset, today = todayISO()) {
  const parts = parseISODate(today);
  if (!parts) throw new Error("Invalid date.");
  if (preset === "this-month") {
    return {
      start: isoDate(parts.y, parts.m, 1),
      end: isoDate(parts.y, parts.m, daysInMonth(parts.y, parts.m)),
      label: "This month",
    };
  }
  if (preset === "last-month") {
    const prev = addMonths(parts.y, parts.m, -1);
    return {
      start: isoDate(prev.y, prev.m, 1),
      end: isoDate(prev.y, prev.m, daysInMonth(prev.y, prev.m)),
      label: "Last month",
    };
  }
  if (preset === "quarter") {
    const startMonth = Math.floor((parts.m - 1) / 3) * 3 + 1;
    const endMonth = startMonth + 2;
    return {
      start: isoDate(parts.y, startMonth, 1),
      end: isoDate(parts.y, endMonth, daysInMonth(parts.y, endMonth)),
      label: "Quarter",
    };
  }
  if (preset === "ytd") {
    return { start: isoDate(parts.y, 1, 1), end: today, label: "Year to date" };
  }
  throw new Error(`Unknown preset: ${preset}`);
}

export function resolvePeriod(preset, today, customStart, customEnd) {
  if (preset === "custom") {
    if (!parseISODate(customStart) || !parseISODate(customEnd)) {
      return { error: "Choose a start and end date." };
    }
    if (customStart > customEnd) return { error: "The end date is before the start date." };
    return { start: customStart, end: customEnd, label: "Custom" };
  }
  try {
    return rangesForPreset(preset, today);
  } catch {
    return { error: "Unknown period." };
  }
}

/**
 * Scale a monthly or annual giving goal onto an inclusive date range.
 * Monthly goals are prorated by the days in each calendar month touched.
 * Annual goals are prorated by the days in each calendar year touched.
 * Returns integer cents.
 */
export function periodGoalCents(goalAmount, goalPeriod, start, end) {
  const amountCents = Math.round(Number(goalAmount) * 100);
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  const from = parseISODate(start);
  const to = parseISODate(end);
  if (!from || !to || start > end) return 0;

  if (goalPeriod === "annual") {
    let cents = 0;
    for (let year = from.y; year <= to.y; year += 1) {
      const overlapStart = start > isoDate(year, 1, 1) ? start : isoDate(year, 1, 1);
      const overlapEnd = end < isoDate(year, 12, 31) ? end : isoDate(year, 12, 31);
      cents += Math.round((amountCents * inclusiveDays(overlapStart, overlapEnd)) / daysInYear(year));
    }
    return cents;
  }

  let cents = 0;
  let year = from.y;
  let month = from.m;
  while (year < to.y || (year === to.y && month <= to.m)) {
    const dim = daysInMonth(year, month);
    const monthStart = isoDate(year, month, 1);
    const monthEnd = isoDate(year, month, dim);
    const overlapStart = start > monthStart ? start : monthStart;
    const overlapEnd = end < monthEnd ? end : monthEnd;
    cents += Math.round((amountCents * inclusiveDays(overlapStart, overlapEnd)) / dim);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return cents;
}

export function parseHHMM(value) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] == null ? 0 : Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return hours * 60 + minutes;
}

export function normalizeHHMM(value) {
  const minutes = parseHHMM(value);
  if (minutes == null) return null;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function minutesFromHours(hours) {
  const value = Number(hours);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 60 * 1000) / 1000;
}

/** Clock ranges that pass midnight count as the same work date plus 24 hours. */
export function minutesFromClockRange(start, end) {
  const from = parseHHMM(start);
  const to = parseHHMM(end);
  if (from == null || to == null) return null;
  let diff = to - from;
  if (diff < 0) diff += 24 * 60;
  return diff;
}

/** Nearest increment. Half steps round away from zero. Can return 0. */
export function roundNearestMinutes(elapsedMs, increment = 1) {
  const ms = Math.max(0, Number(elapsedMs) || 0);
  const step = ROUNDING_INCREMENTS.includes(increment) ? increment : 1;
  const minutes = ms / 60000;
  return Math.round(minutes / step) * step;
}

/**
 * Minutes to store when a timer stops.
 * Uses nearest-increment rounding, and keeps the real elapsed time
 * (to the nearest second) when rounding would erase a short session.
 */
export function timerLoggedMinutes(elapsedMs, increment = 1) {
  const nearest = roundNearestMinutes(elapsedMs, increment);
  if (nearest > 0) return nearest;
  const ms = Math.max(0, Number(elapsedMs) || 0);
  if (ms <= 0) return 0;
  return Math.round(ms / 1000) / 60;
}

export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatHours(minutes) {
  const hours = (Number(minutes) || 0) / 60;
  const rounded2 = Math.round(hours * 100) / 100;
  if (Math.abs(hours - rounded2) < 1e-8) return rounded2.toFixed(2);
  return (Math.round(hours * 10000) / 10000).toFixed(4);
}

export function formatHoursLong(minutes) {
  const safe = Number(minutes) || 0;
  if (safe === 0) return "0m";
  const totalSeconds = Math.round(Math.abs(safe) * 60);
  const sign = safe < 0 ? "-" : "";
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours === 0 && mins === 0) return `${sign}${seconds}s`;
  if (seconds === 0) {
    if (hours === 0) return `${sign}${mins}m`;
    if (mins === 0) return `${sign}${hours}h`;
    return `${sign}${hours}h ${mins}m`;
  }
  if (hours === 0) return `${sign}${mins}m ${seconds}s`;
  return `${sign}${hours}h ${mins}m ${seconds}s`;
}

export function formatMoneyFromCents(cents) {
  const amount = Math.round(Number(cents) || 0);
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, "0");
  const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}.${rem}`;
}

export function centsToFixed(cents) {
  const amount = Math.round(Number(cents) || 0);
  const negative = amount < 0;
  const abs = Math.abs(amount);
  return `${negative ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function entryCents(minutes, rate) {
  const duration = Number(minutes);
  const rateCents = Math.round(Number(rate) * 100);
  if (!Number.isFinite(duration) || !Number.isFinite(rateCents)) return 0;
  return Math.round((duration * rateCents) / 60);
}

export function filterEntries(entries, { start, end, clientId, mode } = {}) {
  return (entries || []).filter((entry) => {
    if (!entry || typeof entry.date !== "string") return false;
    if (start && entry.date < start) return false;
    if (end && entry.date > end) return false;
    if (clientId && entry.clientId !== clientId) return false;
    if (mode && entry.mode !== mode) return false;
    return true;
  });
}

export function compareEntriesAsc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return (a.createdAt || 0) - (b.createdAt || 0);
}

function sumMinutes(entries) {
  return entries.reduce((sum, entry) => sum + (Number(entry.minutes) || 0), 0);
}

function sumCents(entries) {
  return entries.reduce((sum, entry) => sum + entryCents(entry.minutes, entry.rate), 0);
}

export function billableSummary(entries, { start, end, clientId } = {}) {
  const rows = filterEntries(entries, { start, end, clientId, mode: "billable" });
  const billed = rows.filter((entry) => entry.status === "billed");
  const unbilled = rows.filter((entry) => entry.status !== "billed");
  return {
    count: rows.length,
    minutes: sumMinutes(rows),
    totalCents: sumCents(rows),
    billedMinutes: sumMinutes(billed),
    billedCents: sumCents(billed),
    unbilledMinutes: sumMinutes(unbilled),
    unbilledCents: sumCents(unbilled),
  };
}

export function tithingOffset({
  entries,
  donations = [],
  start,
  end,
  goalAmount = 0,
  goalPeriod = "monthly",
  clientId,
} = {}) {
  const rows = filterEntries(entries, { start, end, clientId, mode: "nonprofit" });
  const marked = rows.filter((entry) => entry.status === "credited");
  const open = rows.filter((entry) => entry.status !== "credited");
  const creditedCents = sumCents(rows);
  const goalUnset = !(Number(goalAmount) > 0);
  const goalCents = goalUnset ? 0 : periodGoalCents(goalAmount, goalPeriod, start, end);
  const cashCents = (donations || []).reduce((sum, donation) => {
    if (!donation || typeof donation.date !== "string") return sum;
    if (start && donation.date < start) return sum;
    if (end && donation.date > end) return sum;
    const cents = Math.round(Number(donation.amount) * 100);
    return Number.isFinite(cents) ? sum + cents : sum;
  }, 0);
  const appliedCents = creditedCents + cashCents;
  return {
    count: rows.length,
    minutes: sumMinutes(rows),
    creditedCents,
    markedCents: sumCents(marked),
    openCents: sumCents(open),
    goalCents,
    goalUnset,
    cashCents,
    timeRemainingCents: goalUnset ? 0 : Math.max(0, goalCents - creditedCents),
    timeSurplusCents: goalUnset ? 0 : Math.max(0, creditedCents - goalCents),
    remainingCents: goalUnset ? 0 : Math.max(0, goalCents - appliedCents),
    surplusCents: goalUnset ? 0 : Math.max(0, appliedCents - goalCents),
  };
}

export function statusLabel(status) {
  return STATUS_LABELS[status] || status || "";
}

export function modeLabel(mode) {
  return mode === "nonprofit" ? "Nonprofit / Tithe" : "Billable";
}

export function roundingLabel(increment) {
  if (increment === 5) return "5 min";
  if (increment === 6) return "6 min (0.1 h)";
  if (increment === 15) return "15 min";
  return "Exact (1 min)";
}
