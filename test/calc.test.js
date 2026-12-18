import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  billableSummary,
  entryCents,
  formatDateLabel,
  formatHours,
  formatMoneyFromCents,
  minutesFromClockRange,
  minutesFromHours,
  periodGoalCents,
  rangesForPreset,
  resolvePeriod,
  roundNearestMinutes,
  timerLoggedMinutes,
  tithingOffset,
} from "../js/calc.js";

describe("timer rounding", () => {
  it("rounds to the nearest 1, 5, 6, and 15 minutes with halves away from zero", () => {
    assert.equal(roundNearestMinutes(90 * 1000, 1), 2);
    assert.equal(roundNearestMinutes(30 * 1000, 1), 1);
    assert.equal(roundNearestMinutes(29 * 1000, 1), 0);
    assert.equal(roundNearestMinutes(7 * 60000, 5), 5);
    assert.equal(roundNearestMinutes(8 * 60000, 5), 10);
    assert.equal(roundNearestMinutes(2.5 * 60000, 5), 5);
    assert.equal(roundNearestMinutes(7.5 * 60000, 5), 10);
    assert.equal(roundNearestMinutes(3 * 60000, 6), 6);
    assert.equal(roundNearestMinutes(9 * 60000, 6), 12);
    assert.equal(roundNearestMinutes(2 * 60000, 6), 0);
    assert.equal(roundNearestMinutes(7 * 60000, 15), 0);
    assert.equal(roundNearestMinutes(8 * 60000, 15), 15);
    assert.equal(roundNearestMinutes(22 * 60000, 15), 15);
    assert.equal(roundNearestMinutes(23 * 60000, 15), 30);
  });

  it("treats an unknown increment as exact 1 minute rounding", () => {
    assert.equal(roundNearestMinutes(90 * 1000, 99), 2);
  });

  it("keeps a short session when nearest rounding would erase it", () => {
    assert.equal(timerLoggedMinutes(0, 1), 0);
    assert.equal(timerLoggedMinutes(20 * 1000, 1), 20 / 60);
    assert.equal(timerLoggedMinutes(2 * 60000, 6), 2);
    assert.equal(timerLoggedMinutes(8 * 60000, 5), 10);
    assert.equal(timerLoggedMinutes(90 * 1000, 1), 2);
  });
});

describe("duration entry", () => {
  it("converts decimal hours and overnight clock ranges", () => {
    assert.equal(minutesFromHours(1.5), 90);
    assert.equal(minutesFromHours("0.1"), 6);
    assert.equal(minutesFromHours(0), 0);
    assert.equal(minutesFromHours(-1), null);
    assert.equal(minutesFromHours("abc"), null);
    assert.equal(minutesFromClockRange("09:00", "10:30"), 90);
    assert.equal(minutesFromClockRange("23:30", "00:15"), 45);
    assert.equal(minutesFromClockRange("10:00", "10:00"), 0);
    assert.equal(minutesFromClockRange("25:00", "10:00"), null);
    assert.equal(minutesFromClockRange("10:00", ""), null);
  });
});

describe("periods and goals", () => {
  it("builds calendar ranges around 18 Dec 2026", () => {
    assert.deepEqual(rangesForPreset("this-month", "2026-12-18"), {
      start: "2026-12-01",
      end: "2026-12-31",
      label: "This month",
    });
    assert.deepEqual(rangesForPreset("last-month", "2026-01-15"), {
      start: "2025-12-01",
      end: "2025-12-31",
      label: "Last month",
    });
    assert.deepEqual(rangesForPreset("quarter", "2026-02-01"), {
      start: "2026-01-01",
      end: "2026-03-31",
      label: "Quarter",
    });
    assert.deepEqual(rangesForPreset("quarter", "2026-12-18"), {
      start: "2026-10-01",
      end: "2026-12-31",
      label: "Quarter",
    });
    assert.deepEqual(rangesForPreset("ytd", "2026-12-18"), {
      start: "2026-01-01",
      end: "2026-12-18",
      label: "Year to date",
    });
    assert.equal(formatDateLabel("2026-12-18"), "Fri, Dec 18, 2026");
  });

  it("rejects a custom range that is incomplete or backwards", () => {
    assert.equal(resolvePeriod("custom", "2026-12-18", "", "2026-12-31").error, "Choose a start and end date.");
    assert.equal(resolvePeriod("custom", "2026-12-18", "2026-12-20", "2026-12-01").error, "The end date is before the start date.");
    assert.deepEqual(resolvePeriod("custom", "2026-12-18", "2026-03-01", "2026-03-31"), {
      start: "2026-03-01",
      end: "2026-03-31",
      label: "Custom",
    });
  });

  it("prorates monthly and annual goals by calendar days", () => {
    assert.equal(periodGoalCents(100, "monthly", "2026-03-01", "2026-03-31"), 10000);
    assert.equal(periodGoalCents(100, "monthly", "2026-01-01", "2026-03-31"), 30000);
    assert.equal(periodGoalCents(100, "monthly", "2026-03-01", "2026-03-15"), 4839);
    assert.equal(periodGoalCents(310, "monthly", "2026-01-01", "2026-01-10"), 10000);
    assert.equal(periodGoalCents(100, "monthly", "2026-01-01", "2026-03-15"), 24839);
    assert.equal(periodGoalCents(280, "monthly", "2026-02-01", "2026-02-14"), 14000);
    assert.equal(periodGoalCents(1200, "annual", "2026-01-01", "2026-12-31"), 120000);
    assert.equal(periodGoalCents(1200, "annual", "2026-03-01", "2026-03-31"), 10192);
    assert.equal(periodGoalCents(366, "annual", "2024-02-01", "2024-02-29"), 2900);
    assert.equal(periodGoalCents(36500, "annual", "2026-12-31", "2027-01-01"), 20000);
    assert.equal(periodGoalCents(0, "monthly", "2026-03-01", "2026-03-31"), 0);
    assert.equal(periodGoalCents(100, "monthly", "2026-04-02", "2026-04-01"), 0);
  });
});

describe("billable totals", () => {
  const entries = [
    { id: "1", clientId: "c1", mode: "billable", date: "2026-03-02", minutes: 120, rate: 80, status: "unbilled" },
    { id: "2", clientId: "c1", mode: "billable", date: "2026-03-04", minutes: 60, rate: 50, status: "billed" },
    { id: "3", clientId: "c2", mode: "nonprofit", date: "2026-03-03", minutes: 180, rate: 40, status: "uncredited" },
    { id: "4", clientId: "c1", mode: "billable", date: "2026-04-01", minutes: 60, rate: 80, status: "unbilled" },
  ];

  it("sums hours and money from entry rates, split by billed status", () => {
    const summary = billableSummary(entries, { start: "2026-03-01", end: "2026-03-31" });
    assert.equal(summary.count, 2);
    assert.equal(summary.minutes, 180);
    assert.equal(summary.totalCents, 16000 + 5000);
    assert.equal(summary.unbilledCents, 16000);
    assert.equal(summary.billedCents, 5000);
    assert.equal(summary.unbilledMinutes, 120);
    assert.equal(summary.billedMinutes, 60);
  });

  it("uses the snapshotted rate rather than a later client rate", () => {
    assert.equal(entryCents(120, 80), 16000);
    assert.equal(entryCents(7, 100), 1167);
    assert.equal(formatMoneyFromCents(entryCents(90, 75)), "$112.50");
    assert.equal(formatHours(90), "1.50");
    assert.equal(formatHours(20), "0.3333");
  });
});

describe("tithing offset", () => {
  const entries = [
    { id: "b", clientId: "bill", mode: "billable", date: "2026-03-02", minutes: 120, rate: 200, status: "unbilled" },
    { id: "n1", clientId: "pantry", mode: "nonprofit", date: "2026-03-03", minutes: 120, rate: 40, status: "uncredited" },
    { id: "n2", clientId: "pantry", mode: "nonprofit", date: "2026-03-10", minutes: 60, rate: 40, status: "credited" },
    { id: "old", clientId: "pantry", mode: "nonprofit", date: "2026-02-10", minutes: 600, rate: 40, status: "credited" },
  ];

  it("counts every nonprofit hour in the period, including ones not yet marked credited", () => {
    const result = tithingOffset({
      entries,
      donations: [],
      start: "2026-03-01",
      end: "2026-03-31",
      goalAmount: 500,
      goalPeriod: "monthly",
    });
    assert.equal(result.minutes, 180);
    assert.equal(result.creditedCents, 12000);
    assert.equal(result.markedCents, 4000);
    assert.equal(result.openCents, 8000);
    assert.equal(result.goalCents, 50000);
    assert.equal(result.timeRemainingCents, 38000);
    assert.equal(result.timeSurplusCents, 0);
  });

  it("reports time surplus when credited value passes the goal", () => {
    const result = tithingOffset({
      entries: [
        { mode: "nonprofit", date: "2026-03-03", minutes: 120, rate: 60, status: "uncredited" },
      ],
      donations: [],
      start: "2026-03-01",
      end: "2026-03-31",
      goalAmount: 100,
      goalPeriod: "monthly",
    });
    assert.equal(result.creditedCents, 12000);
    assert.equal(result.timeRemainingCents, 0);
    assert.equal(result.timeSurplusCents, 2000);
    assert.equal(result.remainingCents, 0);
    assert.equal(result.surplusCents, 2000);
  });

  it("applies cash donations to remaining and can create a combined surplus", () => {
    const base = {
      entries: [
        { mode: "nonprofit", date: "2026-03-03", minutes: 60, rate: 40, status: "credited" },
      ],
      start: "2026-03-01",
      end: "2026-03-31",
      goalAmount: 100,
      goalPeriod: "monthly",
    };
    const partial = tithingOffset({
      ...base,
      donations: [
        { date: "2026-03-01", amount: 30 },
        { date: "2026-03-31", amount: 0 },
        { date: "2026-04-01", amount: 999 },
      ],
    });
    assert.equal(partial.creditedCents, 4000);
    assert.equal(partial.cashCents, 3000);
    assert.equal(partial.timeRemainingCents, 6000);
    assert.equal(partial.remainingCents, 3000);
    assert.equal(partial.surplusCents, 0);

    const over = tithingOffset({
      entries: [
        { mode: "nonprofit", date: "2026-03-03", minutes: 120, rate: 40, status: "credited" },
      ],
      donations: [{ date: "2026-03-15", amount: 30 }],
      start: "2026-03-01",
      end: "2026-03-31",
      goalAmount: 100,
      goalPeriod: "monthly",
    });
    assert.equal(over.creditedCents, 8000);
    assert.equal(over.cashCents, 3000);
    assert.equal(over.timeRemainingCents, 2000);
    assert.equal(over.timeSurplusCents, 0);
    assert.equal(over.remainingCents, 0);
    assert.equal(over.surplusCents, 1000);
  });

  it("does not invent a surplus when the goal is unset", () => {
    const result = tithingOffset({
      entries: [{ mode: "nonprofit", date: "2026-03-03", minutes: 60, rate: 40, status: "credited" }],
      donations: [{ date: "2026-03-03", amount: 25 }],
      start: "2026-03-01",
      end: "2026-03-31",
      goalAmount: 0,
      goalPeriod: "monthly",
    });
    assert.equal(result.goalUnset, true);
    assert.equal(result.creditedCents, 4000);
    assert.equal(result.cashCents, 2500);
    assert.equal(result.remainingCents, 0);
    assert.equal(result.surplusCents, 0);
    assert.equal(result.timeSurplusCents, 0);
  });
});
