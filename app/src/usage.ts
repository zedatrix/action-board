export type UsagePeriod = "this_week" | "last_7_days" | "last_30_days";
export type Share = { pct: number; lt1: boolean };
type BotRow<T> = Share & { bot: string; children: T[] };
type Routine = Share & {
  name: string;
  cadence: string | null;
  kind: "routine" | "not_from_routine" | "other_routines" | "deleted_routines";
};
type Day = Share & { label: string; date: string };
export type ActivityKind = "bot" | "routines" | "chats" | "group_chats";
type Report = {
  range: string;
  on_demand_pct: number | null;
  routine?: BotRow<Routine>[];
  day?: BotRow<Day>[];
  activity?: BotRow<Share & { kind: ActivityKind }>[];
};
type Reset = { resets_at: string | null; resets_label: string | null };

export type UsageSnapshot = {
  taken_at: string;
  plan: string | null;
  weekly: Reset & { pct_used: number };
  on_demand: Reset & { used: number; limit: number };
  reports: Partial<Record<UsagePeriod, Report>>;
};

const newestFirst = (a: UsageSnapshot, b: UsageSnapshot) => Date.parse(b.taken_at) - Date.parse(a.taken_at);
const payrollPrefixes = ["Simon", "Tommy", "Paladin"] as const;
const isPayrollBot = (bot: string) => payrollPrefixes.some((prefix) => bot.startsWith(prefix));
export const spendGroups = [...payrollPrefixes, "Tyrol", "Six", "Cally", "Other bots"] as const;
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
export const usageDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const formatUsageDate = (date: string) => shortDate.format(new Date(date));
export const formatUsageShare = (pct: number) => percent.format(pct / 100);
export const formatEstimatedSpend = (value: number) => `~${usageDollars.format(value)} est.`;

export function spendGroup(bot: string): typeof spendGroups[number] {
  const payroll = payrollPrefixes.find((prefix) => bot.startsWith(prefix));
  if (payroll) return payroll;
  if (bot.startsWith("Tyrol")) return "Tyrol";
  if (bot === "Six" || bot === "Cally") return bot;
  return "Other bots";
}

export function latestSnapshot(snapshots: UsageSnapshot[]) {
  return snapshots.reduce<UsageSnapshot | undefined>((latest, snap) =>
    !latest || newestFirst(snap, latest) < 0 ? snap : latest, undefined);
}

function scaleBreakdown<T extends Share>(rows: T[], botPct: number, periodPct: number, remainder?: T) {
  const subtotal = rows.reduce((sum, row) => sum + (row === remainder ? 0 : row.pct), 0);
  // Rounded report rows can disagree with the bot total. Use the non-routine row
  // to absorb the difference where possible, otherwise scale the reported weights.
  if (remainder && botPct > 0 && subtotal <= botPct) {
    return rows.map((row) => ({
      ...row, pct: (row === remainder ? botPct - subtotal : row.pct) / botPct * periodPct,
    }));
  }
  const total = subtotal + (remainder?.pct ?? 0);
  return rows.map((row) => ({ ...row, pct: total > 0 ? row.pct / total * periodPct : 0 }));
}

export function botShares(snap: UsageSnapshot, period: UsagePeriod, bots: ReturnType<typeof periodShares>["bots"]) {
  const report = snap.reports[period];
  return bots.map((bot) => {
    const routine = report?.routine?.find((row) => row.bot === bot.bot);
    const activity = report?.activity?.find((row) => row.bot === bot.bot);
    const children = routine ? scaleBreakdown(routine.children, routine.pct, bot.pct,
      routine.children.find((row) => row.kind === "not_from_routine")) : [];
    return {
      ...bot,
      routines: children.filter((row) => row.kind !== "not_from_routine"),
      notFromRoutine: children.find((row) => row.kind === "not_from_routine"),
      activity: activity && scaleBreakdown(activity.children, activity.pct, bot.pct),
    };
  });
}

function payrollRoutines(bots: BotRow<Routine>[]) {
  return [...bots.filter(({ bot }) => bot === "Six"), ...bots.filter(({ bot }) => bot.startsWith("Tyrol"))]
    .flatMap(({ bot, pct, children }) => children
      .filter(({ kind, name }) => kind === "routine" && /payroll/i.test(name))
      .map((routine) => ({ bot, botPct: pct, routine })));
}

export function payrollGroup(snap: UsageSnapshot, period: UsagePeriod, bots: ReturnType<typeof periodShares>["bots"]) {
  const byBot = new Map(bots.map(({ bot, pct }) => [bot, pct]));
  const parts = [
    ...bots.filter(({ bot }) => isPayrollBot(bot)).map(({ bot, pct }) => ({ name: bot, pct, lt1: false })),
    ...payrollRoutines(snap.reports[period]?.routine ?? []).flatMap(({ bot, botPct, routine }) => {
      const pct = byBot.get(bot) ?? 0;
      return botPct > 0 && pct > 0 ? [{ ...routine, pct: pct * routine.pct / botPct }] : [];
    }),
  ];
  const pct = parts.reduce((sum, part) => sum + part.pct, 0);
  return { pct, parts, everythingElse: 100 - pct };
}

function cycleStartDate(reset: string | null) {
  if (!reset || !Number.isFinite(Date.parse(reset))) return null;
  const previousMonthEnd = new Date(`${reset.slice(0, 7)}-01T00:00:00Z`);
  previousMonthEnd.setUTCDate(0);
  const day = Math.min(Number(reset.slice(8, 10)), previousMonthEnd.getUTCDate());
  const date = `${previousMonthEnd.toISOString().slice(0, 7)}-${String(day).padStart(2, "0")}`;
  return new Date(date + reset.slice(10)).toISOString().slice(0, 10);
}

function botCycleShares(rows: BotRow<Day>[], start: string | null, lt1Pct: number) {
  const byBot = new Map<string, number>();
  if (!start) return byBot;
  for (const { bot, children } of rows) {
    let pct = byBot.get(bot) ?? 0;
    for (const day of children) {
      if (day.date >= start) pct += day.lt1 ? lt1Pct : day.pct;
    }
    byBot.set(bot, pct);
  }
  return byBot;
}

export function dailyGroupShares(snap: UsageSnapshot) {
  const periods = ["last_30_days", "last_7_days", "this_week"] as const;
  const period = periods.find((period) => snap.reports[period]?.day?.some(({ children }) => children.length))
    ?? "last_7_days";
  const rows = snap.reports[period]?.day ?? [];
  const byDate = new Map<string, Map<typeof spendGroups[number], { exactPct: number; lt1Count: number }>>();
  let known = 0;
  let lt1Count = 0;
  for (const { bot, children } of rows) {
    const group = spendGroup(bot);
    for (const { date, pct, lt1 } of children) {
      const shares = byDate.get(date) ?? new Map();
      const share = shares.get(group) ?? { exactPct: 0, lt1Count: 0 };
      if (lt1) {
        lt1Count++;
        share.lt1Count++;
      } else {
        known += pct;
        share.exactPct += pct;
      }
      shares.set(group, share);
      byDate.set(date, shares);
    }
  }
  const lt1Pct = lt1Count ? Math.min(0.99, Math.max(0, 100 - known) / lt1Count) : 0;
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, shares]) => ({
    date,
    segments: spendGroups.map((group) => {
      const { exactPct, lt1Count } = shares.get(group) ?? { exactPct: 0, lt1Count: 0 };
      const pct = exactPct + lt1Count * lt1Pct;
      return { group, pct, exactPct, lt1Count };
    }),
  }));
  const start = cycleStartDate(snap.on_demand.resets_at);
  const byBot = botCycleShares(rows, start, lt1Pct);
  const cyclePct = [...byBot.values()].reduce((sum, pct) => sum + pct, 0);
  const dollarsPerPoint = cyclePct > 0 ? snap.on_demand.used / cyclePct : null;
  return { period, days, rows, lt1Pct, cycle: { start, period, byBot, dollarsPerPoint } };
}

export function estDollars(snap: UsageSnapshot, botName: string, cycle = dailyGroupShares(snap).cycle) {
  const pct = cycle.byBot.get(botName);
  if (pct !== undefined && cycle.dollarsPerPoint !== null) {
    return { dollars: pct * cycle.dollarsPerPoint, period: cycle.period };
  }
}

export function payrollDollars(snap: UsageSnapshot, cycle: ReturnType<typeof dailyGroupShares>["cycle"]) {
  const bots = snap.reports.last_30_days?.routine;
  if (!bots || cycle.dollarsPerPoint === null) return;
  let pct = 0;
  for (const [bot, botPct] of cycle.byBot) {
    if (isPayrollBot(bot)) pct += botPct;
  }
  for (const { bot, botPct, routine } of payrollRoutines(bots)) {
    if (botPct > 0) pct += (cycle.byBot.get(bot) ?? 0) * routine.pct / botPct;
  }
  return pct * cycle.dollarsPerPoint;
}

type Week = { start: string; end: string; dates: string[] };
type ResetPeriod = Week & { resetAligned: boolean; current: boolean };

function weeksOf(days: readonly { date: string }[]) {
  const weeks = new Map<string, Week>();
  for (const date of [...new Set(days.map((day) => day.date))].sort()) {
    const tuesday = new Date(date);
    tuesday.setUTCDate(tuesday.getUTCDate() - (tuesday.getUTCDay() + 5) % 7);
    const start = tuesday.toISOString().slice(0, 10);
    let week = weeks.get(start);
    if (!week) {
      const monday = new Date(tuesday);
      monday.setUTCDate(monday.getUTCDate() + 6);
      week = { start, end: monday.toISOString().slice(0, 10), dates: [] };
      weeks.set(start, week);
    }
    week.dates.push(date);
  }
  return [...weeks.values()];
}

export function resetPeriods(days: readonly { date: string }[], reset: string | null): ResetPeriod[] {
  const currentEnd = Date.parse(reset ?? "");
  if (!Number.isFinite(currentEnd)) {
    return weeksOf(days).map((week, index, weeks) => ({
      ...week, resetAligned: false, current: index === weeks.length - 1,
    }));
  }

  const dayMs = 86_400_000;
  const weekMs = 7 * dayMs;
  const endDay = Math.floor(currentEnd / dayMs) * dayMs;
  const periods = new Map<number, ResetPeriod>();
  for (const date of [...new Set(days.map((day) => day.date))].sort()) {
    // The reset's UTC date belongs to the period ending on it.
    const weeksBack = Math.floor((endDay - Date.parse(date)) / weekMs);
    if (weeksBack < 0) continue;
    const end = currentEnd - weeksBack * weekMs;
    let period = periods.get(end);
    if (!period) {
      period = {
        start: new Date(end - weekMs).toISOString(), end: new Date(end).toISOString(), dates: [],
        resetAligned: true, current: weeksBack === 0,
      };
      periods.set(end, period);
    }
    period.dates.push(date);
  }
  return [...periods.values()];
}

export function splitWeekDaysByCycle<T extends { date: string }>(days: readonly T[], cycleStart: string | null) {
  const inCycle: T[] = [];
  const preCycle: T[] = [];
  if (cycleStart) {
    for (const day of days) {
      (day.date < cycleStart ? preCycle : inCycle).push(day);
    }
  }
  return { inCycle, preCycle };
}

export function weekTotals(days: readonly { pct: number; dollars: number | null }[]) {
  return days.reduce<{ pct: number; dollars: number }>((total, day) => ({
    pct: total.pct + day.pct, dollars: total.dollars + (day.dollars ?? 0),
  }),
    { pct: 0, dollars: 0 });
}

export function dailySpend(snap: UsageSnapshot) {
  const { period, days, rows, lt1Pct, cycle } = dailyGroupShares(snap);
  return {
    period,
    rows,
    lt1Pct,
    cycle,
    days: days.map(({ date, segments }) => {
      const rate = cycle.start && date >= cycle.start ? cycle.dollarsPerPoint : null;
      const dailySegments = segments.map((segment) => ({
        ...segment, dollars: rate === null ? null : segment.pct * rate,
      }));
      const totals = weekTotals(dailySegments);
      return {
        date, pct: totals.pct, dollars: rate === null ? null : totals.dollars, segments: dailySegments,
      };
    }),
  };
}

export function periodShares(snap: UsageSnapshot, period: Pick<ResetPeriod, "dates">, spend = dailySpend(snap)) {
  const dates = new Set(period.dates);
  const rows = spend.rows.map(({ bot, children }) => {
    const days = children.filter(({ date }) => dates.has(date)).map((day) => ({
      date: day.date, pct: day.lt1 ? spend.lt1Pct : day.pct,
    }));
    return { bot, days, pct: days.reduce((sum, day) => sum + day.pct, 0) };
  });
  const total = rows.reduce((sum, bot) => sum + bot.pct, 0);
  const normalize = (pct: number) => total > 0 ? pct / total * 100 : 0;
  const bots = rows.map(({ bot, days, pct }) => ({
    bot, pct: normalize(pct), days: days.map((day) => ({ ...day, pct: normalize(day.pct) })),
  })).sort((a, b) => b.pct - a.pct);
  const days = spend.days.filter(({ date }) => dates.has(date)).map((day) => {
    const segments = day.segments.map(({ group, pct, dollars }) => ({ group, pct: normalize(pct), dollars }));
    return { ...day, segments, pct: weekTotals(segments).pct };
  });
  return { bots, days };
}

export function onDemandHistory(snapshots: UsageSnapshot[]) {
  return [...snapshots].sort((a, b) => newestFirst(b, a)).map(({ taken_at, on_demand: { used, limit } }) => ({
    taken_at, used, limit, pct_used: limit ? 100 * used / limit : 0,
  }));
}
