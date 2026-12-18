import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTimesheet, parseBackup, serializeBackup } from "../js/export.js";

const clients = [
  { id: "c1", name: 'Northwind, "Books"', mode: "billable", hourlyRate: 90, notes: "", archived: false, createdAt: 1, updatedAt: 1 },
  { id: "c2", name: "Community Pantry", mode: "nonprofit", hourlyRate: 40, notes: "Shelf", archived: false, createdAt: 2, updatedAt: 2 },
];

const entries = [
  {
    id: "e1",
    clientId: "c1",
    mode: "billable",
    date: "2026-03-02",
    start: "",
    end: "",
    minutes: 120,
    task: "Monthly close",
    rate: 80,
    status: "unbilled",
    source: "manual",
    createdAt: 10,
    updatedAt: 10,
  },
  {
    id: "e2",
    clientId: "c2",
    mode: "nonprofit",
    date: "2026-03-03",
    start: "09:00",
    end: "12:00",
    minutes: 180,
    task: "Food shelf",
    rate: 40,
    status: "uncredited",
    source: "manual",
    createdAt: 11,
    updatedAt: 11,
  },
];

const donations = [{ id: "d1", date: "2026-03-04", amount: 50, note: "Check", createdAt: 12 }];
const settings = { id: "app", goalAmount: 500, goalPeriod: "monthly", rounding: 6, theme: "dark" };

describe("CSV timesheet", () => {
  it("escapes names and includes billable totals plus the giving offset", () => {
    const sheet = buildTimesheet({
      entries,
      clients,
      donations,
      settings,
      start: "2026-03-01",
      end: "2026-03-31",
      clientId: "",
    });
    assert.match(sheet.csv, /"Northwind, ""Books"""/);
    assert.match(sheet.csv, /2026-03-02,"Northwind, ""Books""",Billable,Monthly close,,,2\.00,80\.00,160\.00,Unbilled/);
    assert.match(sheet.csv, /Food shelf,09:00,12:00,3\.00,40\.00,120\.00,Uncredited/);
    assert.match(sheet.csv, /Billable total,2\.00,160\.00/);
    assert.match(sheet.csv, /Unbilled,2\.00,160\.00/);
    assert.match(sheet.csv, /Billed,0\.00,0\.00/);
    assert.match(sheet.csv, /Nonprofit hours,3\.00,120\.00/);
    assert.match(sheet.csv, /Time credited,3\.00,120\.00/);
    assert.match(sheet.csv, /Cash donated,,50\.00/);
    assert.match(sheet.csv, /Period goal,,500\.00/);
    assert.match(sheet.csv, /Remaining,,330\.00/);
    assert.match(sheet.csv, /Surplus,,0\.00/);
    assert.match(sheet.csv, /Remaining from time alone,,380\.00/);
    assert.equal(sheet.rows.length, 2);
  });

  it("filters rows by client while the giving block still covers every client", () => {
    const extra = {
      ...entries[1],
      id: "e3",
      minutes: 600,
      rate: 50,
      status: "credited",
    };
    const sheet = buildTimesheet({
      entries: [...entries, extra],
      clients,
      donations,
      settings,
      start: "2026-03-01",
      end: "2026-03-31",
      clientId: "c1",
    });
    assert.equal(sheet.rows.length, 1);
    assert.equal(sheet.rows[0].client, 'Northwind, "Books"');
    assert.match(sheet.csv, /Nonprofit hours,0\.00,0\.00/);
    assert.match(sheet.csv, /Time credited,13\.00,620\.00/);
    assert.equal(sheet.giving.creditedCents, 12000 + 50000);
    assert.equal(sheet.giving.surplusCents, 12000 + 50000 + 5000 - 50000);
  });

  it("shows time surplus and combined surplus on the summary rows", () => {
    const sheet = buildTimesheet({
      entries: [{ ...entries[1], minutes: 900, rate: 40 }],
      clients,
      donations: [{ ...donations[0], amount: 50 }],
      settings: { ...settings, goalAmount: 500 },
      start: "2026-03-01",
      end: "2026-03-31",
    });
    assert.equal(sheet.giving.creditedCents, 60000);
    assert.equal(sheet.giving.timeSurplusCents, 10000);
    assert.equal(sheet.giving.surplusCents, 15000);
    assert.equal(sheet.giving.remainingCents, 0);
    assert.match(sheet.csv, /Surplus,,150\.00/);
    assert.match(sheet.csv, /Surplus from time alone,,100\.00/);
    assert.match(sheet.csv, /Remaining,,0\.00/);
  });
});

describe("JSON backup", () => {
  const timer = {
    id: "active",
    clientId: "c1",
    task: "Payroll",
    startedAt: 1_700_000_000_000,
    rate: 80,
    mode: "billable",
  };

  it("round-trips clients, entries, donations, settings, and a running timer", () => {
    const raw = serializeBackup({ clients, entries, donations, settings, timer }, "2026-03-05T12:00:00.000Z");
    const parsed = parseBackup(raw);
    assert.deepEqual(parsed.clients, clients);
    assert.deepEqual(parsed.entries, entries);
    assert.deepEqual(parsed.donations, donations);
    assert.deepEqual(parsed.settings, settings);
    assert.deepEqual(parsed.timer, timer);
    assert.equal(JSON.parse(raw).app, "hours");
    assert.equal(JSON.parse(raw).version, 1);
    assert.equal(JSON.parse(raw).exportedAt, "2026-03-05T12:00:00.000Z");
  });

  it("accepts numeric strings and keeps fractional timer minutes", () => {
    const parsed = parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: [{ ...clients[0], hourlyRate: "80" }],
      entries: [{ ...entries[0], minutes: "0.333333", rate: "60", status: null }],
      donations: [],
      settings: { goalAmount: "10.5", goalPeriod: "annual" },
      timer: null,
    }));
    assert.equal(parsed.clients[0].hourlyRate, 80);
    assert.equal(parsed.entries[0].minutes, 0.333);
    assert.equal(parsed.entries[0].status, "unbilled");
    assert.equal(parsed.settings.goalAmount, 10.5);
    assert.equal(parsed.settings.goalPeriod, "annual");
    assert.equal(parsed.settings.rounding, 1);
    assert.equal(parsed.settings.theme, "system");
    assert.equal(parsed.timer, null);
  });

  it("rejects files that are not an Hours backup", () => {
    assert.throws(() => parseBackup("{"), /valid JSON/);
    assert.throws(() => parseBackup("{}"), /not an Hours backup/);
    assert.throws(() => parseBackup(JSON.stringify({ app: "hours", version: 2, clients: [], entries: [], donations: [] })), /Unsupported backup version/);
    assert.throws(() => parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: [{ ...clients[0], mode: "volunteer" }],
      entries: [],
      donations: [],
    })), /Invalid mode/);
    assert.throws(() => parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: [{ ...clients[0], hourlyRate: -5 }],
      entries: [],
      donations: [],
    })), /Invalid rate/);
    assert.throws(() => parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: clients,
      entries: [{ ...entries[0], date: "2026-02-31" }],
      donations: [],
    })), /Invalid entry date/);
    assert.throws(() => parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: [clients[0], clients[0]],
      entries: [],
      donations: [],
    })), /Duplicate client id/);
    assert.throws(() => parseBackup(JSON.stringify({
      app: "hours",
      version: 1,
      clients: [],
      entries: [{ ...entries[1], status: "billed" }],
      donations: [],
    })), /Invalid entry status/);
  });
});
