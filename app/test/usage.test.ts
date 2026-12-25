import { expect, it } from "vitest";
import { botShares, dailyGroupShares, dailySpend, estDollars, latestSnapshot, onDemandHistory, payrollDollars, payrollGroup, periodShares, resetPeriods, spendGroup, splitWeekDaysByCycle, weekTotals, type UsageSnapshot } from "../src/usage";
import fixture from "./fixtures/usage-20261207.json";
import monthlyFixture from "./fixtures/usage-20261207-1512.json";

const snapshots = fixture.snapshots as UsageSnapshot[];
const snap = snapshots[0];
const latest = latestSnapshot(monthlyFixture.snapshots as UsageSnapshot[])!;
const tyrol = "Tyrol · Example Bot A";
const simon = "Simon · Example Bot B";

it("replays the real usage snapshot", () => {
  expect(latestSnapshot(snapshots)).toBe(snap);
  expect(snap.weekly.pct_used).toBe(100);
  expect(snap.on_demand.limit).toBe(8000);
  expect(snap.on_demand.used).toBeGreaterThan(7000);
});

it.each([
  ["2026-12-01", "this_week", 38, 12, 5],
  ["2026-11-24", "last_30_days", 31, 14, 4],
] as const)("uses the %s reset period as the denominator for bots, charts, and trend cells",
  (start, window, rawTotal, rawTyrol, rawLastDay) => {
    const spend = dailySpend(latest);
    const period = resetPeriods(spend.days, latest.weekly.resets_at).find((week) => week.start.startsWith(start))!;
    const { bots, days } = periodShares(latest, period);
    const sum = (rows: { pct: number }[]) => rows.reduce((total, { pct }) => total + pct, 0);
    expect(bots.map(({ bot }) => bot).sort()).toEqual(latest.reports.last_30_days!.day!.map(({ bot }) => bot).sort());
    expect(bots.map(({ pct }) => pct)).toEqual(bots.map(({ pct }) => pct).sort((a, b) => b - a));
    expect(sum(bots)).toBeCloseTo(100, 2);
    expect(sum(days)).toBeCloseTo(100, 2);
    expect(sum(bots.flatMap((bot) => bot.days))).toBeCloseTo(100, 2);
    expect(days.map(({ date }) => date)).toEqual(period.dates);
    expect(bots[0]).toMatchObject({ bot: tyrol, pct: expect.closeTo(rawTyrol / rawTotal * 100) });
    expect(days.at(-1)!.pct).toBeCloseTo(rawLastDay / rawTotal * 100);

    for (const { date, segments, pct, dollars } of days) {
      expect(pct).toBeCloseTo(sum(segments));
      const original = spend.days.find((day) => day.date === date)!;
      expect(dollars).toBe(original.dollars);
      for (const segment of segments) {
        const cells = bots.filter(({ bot }) => spendGroup(bot) === segment.group).flatMap((bot) => bot.days);
        expect(segment.pct).toBeCloseTo(sum(cells.filter((cell) => cell.date === date)));
      }
      expect(segments.map((segment) => segment.dollars)).toEqual(original.segments.map((segment) => segment.dollars));
    }

    const breakdown = botShares(latest, window, bots);
    for (const { pct, routines, notFromRoutine, activity } of breakdown) {
      if (notFromRoutine) expect(sum([...routines, notFromRoutine])).toBeCloseTo(pct);
      if (activity?.length) expect(sum(activity)).toBeCloseTo(pct);
    }
    const payroll = payrollGroup(latest, window, bots);
    expect(payroll.pct).toBeCloseTo(sum(payroll.parts));
    expect(payroll.pct + payroll.everythingElse).toBeCloseTo(100);
    expect(payroll.parts.find(({ name }) => name === simon)?.pct).toBe(bots.find(({ bot }) => bot === simon)?.pct);
    const routineBot = latest.reports[window]!.routine!.find(({ bot }) => bot === tyrol)!;
    const driver = routineBot.children.find(({ name }) => name === "Payroll example routine 30")!;
    expect(payroll.parts.find(({ name }) => name === driver.name)?.pct)
      .toBeCloseTo(bots[0].pct * driver.pct / routineBot.pct);
    expect(breakdown[0].routines.find(({ name }) => name === driver.name)?.pct)
      .toBeCloseTo(bots[0].pct * driver.pct / routineBot.pct);
  },
);

it("allocates bot and payroll spend from billing-cycle shares", () => {
  const perPoint = latest.on_demand.used / 50;
  expect(estDollars(latest, tyrol)).toEqual({ period: "last_30_days", dollars: 18 * perPoint });
  const estimates = latest.reports.last_30_days!.day!.map(({ bot }) => estDollars(latest, bot));
  expect(estimates.every((estimate) => estimate !== undefined)).toBe(true);
  expect(estimates.reduce((sum, estimate) => sum + estimate!.dollars, 0)).toBeCloseTo(latest.on_demand.used);
  expect(estDollars(snap, tyrol)?.period).toBe("last_7_days");
  expect(estDollars({ ...snap, reports: { this_week: snap.reports.this_week } }, tyrol)?.period).toBe("this_week");
  expect(payrollDollars(latest, dailySpend(latest).cycle)).toBeCloseTo(
    perPoint * (4 + 12 * 5 / 24 + 18 * 4 / 43),
  );
});

it("shows on-demand history", () => {
  expect(onDemandHistory(snapshots)).toEqual([{
    taken_at: snap.taken_at, used: snap.on_demand.used, limit: 8000, pct_used: expect.closeTo(90.016, 2),
  }]);
});

it("uses daily group shares from the newest 30-day report to estimate spend", () => {
  const { days, period } = dailyGroupShares(latest);
  expect(period).toBe("last_30_days");
  expect(days.map(({ date }) => date)).toEqual(Array.from({ length: 31 }, (_, index) =>
    new Date(Date.UTC(2026, 10, 7 + index)).toISOString().slice(0, 10)));
  for (const { segments } of days) {
    expect(segments.map(({ group }) => group)).toEqual(["Simon", "Tommy", "Paladin", "Tyrol", "Six", "Cally", "Other bots"]);
  }

  const rows = latest.reports.last_30_days!.day!;
  const simonDec5 = rows.find(({ bot }) => bot === simon)!.children.find(({ date }) => date === "2026-12-05")!;
  const tommyDec5 = rows.find(({ bot }) => bot.startsWith("Tommy"))!.children.find(({ date }) => date === simonDec5.date);
  expect(tommyDec5?.lt1).toBe(true);
  const [simonShare, tommyShare] = days.find(({ date }) => date === simonDec5.date)!.segments;
  expect(simonShare).toMatchObject({ pct: simonDec5.pct, lt1Count: 0 });
  expect(tommyShare.lt1Count).toBe(1);
  const spend = dailySpend(latest).days.find(({ date }) => date === simonDec5.date)!.segments[0];
  expect(spend.dollars).toBeCloseTo(latest.on_demand.used * simonDec5.pct / 50);

  const paladinDays = rows.find(({ bot }) => bot.startsWith("Paladin"))!.children;
  expect(paladinDays).toHaveLength(5);
  expect(days.filter(({ segments }) => segments[2].lt1Count).map(({ date }) => date))
    .toEqual(paladinDays.map(({ date }) => date));
});

it("sums plotted segments into day readouts and allocates all spend to cycle days", () => {
  const { days, cycle } = dailySpend(latest);
  expect(cycle.start).toBe("2026-11-29");
  for (const { date, pct, dollars, segments } of days) {
    expect(pct).toBeCloseTo(segments.reduce((sum, segment) => sum + segment.pct, 0));
    if (date < "2026-11-29") {
      expect(dollars).toBeNull();
      expect(segments.every((segment) => segment.dollars === null)).toBe(true);
    } else {
      expect(segments.every((segment) => segment.dollars !== null)).toBe(true);
      expect(dollars).toBeCloseTo(segments.reduce((sum, segment) => sum + segment.dollars!, 0));
    }
  }

  expect(weekTotals(days)).toEqual({ pct: expect.closeTo(100, 2), dollars: expect.closeTo(latest.on_demand.used, 2) });
  expect(weekTotals(days.filter(({ date }) => date >= "2026-11-29")).pct).toBeCloseTo(50);
  const dec4 = days.find(({ date }) => date === "2026-12-04")!;
  expect(dec4.pct).toBe(12);
  expect(dec4.segments.map(({ pct }) => pct)).toEqual([1, 0, 0, 4, 2, 2, 3]);
  expect(dec4.segments.reduce((sum, segment) => sum + segment.lt1Count, 0)).toBe(11);
  for (const segment of dec4.segments) {
    expect(segment.dollars).toBeCloseTo(latest.on_demand.used * segment.pct / 50);
  }
  expect(dec4.dollars).toBeCloseTo(1798.704);
});

it.each([[96, 0.8], [95, 0.99]])("fills the remaining share after %s%% known, up to 0.99 per cell", (known, lt1Pct) => {
  const report = latest.reports.last_30_days!;
  const days = report.day![0].children.slice(-6).map((day, index) => ({
    ...day, lt1: index !== 0, pct: index === 0 ? known : 0.5,
  }));
  const snapshot = {
    ...latest, reports: { last_30_days: { ...report, day: [{ ...report.day![0], children: days }] } },
  };
  const { days: plotted } = dailyGroupShares(snapshot);
  const selected = periodShares(snapshot, { dates: days.map(({ date }) => date) });
  expect(selected.bots[0].days[1].pct).toBeCloseTo(lt1Pct / (known + 5 * lt1Pct) * 100);
  expect(weekTotals(selected.days).pct).toBeCloseTo(100);
  expect(plotted.slice(1).map(({ segments }) => segments[3].pct)).toEqual(Array(5).fill(lt1Pct));
  expect(plotted.flatMap(({ segments }) => segments).reduce((sum, segment) => sum + segment.pct, 0))
    .toBeCloseTo(known + 5 * lt1Pct);
});

it("clamps calendar-month subtraction before converting the start to a UTC date", () => {
  const { cycle } = dailySpend({ ...latest, on_demand: { ...latest.on_demand, resets_at: "2027-03-31T23:30:00-05:00" } });
  expect(cycle.start).toBe("2027-03-01");
});

it("keeps absent payroll bots at zero on every plotted day", () => {
  const report = latest.reports.last_30_days!;
  const { days } = dailySpend({
    ...latest,
    reports: { last_30_days: { ...report, day: report.day!.filter(({ bot }) => !bot.startsWith("Paladin")) } },
  });
  expect(days).toHaveLength(31);
  for (const { dollars, segments } of days) {
    expect(segments[2]).toEqual({ group: "Paladin", pct: 0, exactPct: 0, lt1Count: 0, dollars: dollars === null ? null : 0 });
  }
});

it("groups daily usage by weekly reset and sums each period", () => {
  const { days } = dailySpend(latest);
  const weeks = resetPeriods(days, latest.weekly.resets_at);
  const newest = weeks[weeks.length - 1];
  expect(newest).toMatchObject({
    start: "2026-12-01T20:22:00.000Z", end: "2026-12-08T20:22:00.000Z", current: true,
    dates: ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"],
  });
  expect(weeks[weeks.length - 2]).toMatchObject({
    start: "2026-11-24T20:22:00.000Z", end: "2026-12-01T20:22:00.000Z", current: false,
    dates: ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"],
  });
  expect(weeks[weeks.length - 3].dates).toEqual([
    "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24",
  ]);
  expect(weeks.flatMap(({ dates }) => dates)).toEqual(days.map(({ date }) => date));

});

it("rolls the current and historical bounds forward with the next snapshot reset", () => {
  const { days } = dailySpend(latest);
  const next = { ...latest, weekly: { ...latest.weekly, resets_at: "2026-12-15T15:22:00-05:00" } };
  const weeks = resetPeriods(days, latest.weekly.resets_at);
  const oneWeekLater = (iso: string) => new Date(Date.parse(iso) + 7 * 86_400_000).toISOString();
  const shiftedDays = days.map(({ date }) => ({ date: oneWeekLater(date).slice(0, 10) }));
  expect(resetPeriods(shiftedDays, next.weekly.resets_at)).toEqual(weeks.map((week) => ({
    ...week, start: oneWeekLater(week.start), end: oneWeekLater(week.end),
    dates: week.dates.map((date) => oneWeekLater(date).slice(0, 10)),
  })));
  expect(resetPeriods(days, next.weekly.resets_at)).toEqual(weeks.map((week) => ({ ...week, current: false })));
});

it("uses the UTC date of the reset when the timestamp crosses midnight", () => {
  const days = [{ date: "2026-12-02" }, { date: "2026-12-03" }, { date: "2026-12-09" }];
  expect(resetPeriods(days, "2026-12-08T22:30:00-05:00")).toMatchObject([
    { end: "2026-12-02T03:30:00.000Z", dates: ["2026-12-02"] },
    { end: "2026-12-09T03:30:00.000Z", dates: ["2026-12-03", "2026-12-09"] },
  ]);
});

it("falls back to UTC Tuesday to Monday weeks when the weekly reset is missing", () => {
  const { days } = dailySpend(latest);
  const weeks = resetPeriods(days, null);
  expect(weeks[0]).toMatchObject({
    start: "2026-11-03", end: "2026-11-09", dates: ["2026-11-07", "2026-11-08", "2026-11-09"],
    resetAligned: false, current: false,
  });
  expect(weeks[weeks.length - 1]).toMatchObject({
    start: "2026-12-01", end: "2026-12-07", current: true,
    dates: ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"],
  });
});

it("falls back to the seven-day spend report when monthly day rows are missing", () => {
  const { period, days } = dailyGroupShares(snap);
  expect(period).toBe("last_7_days");
  expect(days).toHaveLength(8);
  expect(dailyGroupShares({ ...snap, reports: {} }).days).toEqual([]);
});

it("splits the Nov 24 reset period at the billing-cycle start", () => {
  const { days, cycle } = dailySpend(latest);
  const week = resetPeriods(days, latest.weekly.resets_at).find(({ start }) => start === "2026-11-24T20:22:00.000Z")!;
  const weekDays = days.filter(({ date }) => week.dates.includes(date));
  const { inCycle, preCycle } = splitWeekDaysByCycle(weekDays, cycle.start);
  expect(preCycle.map(({ date }) => date)).toEqual([
    "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28",
  ]);
  expect(inCycle.map(({ date }) => date)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
});
