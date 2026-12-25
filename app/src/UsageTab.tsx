import { useEffect, useState } from "react";
import { ProgressBar } from "./ProgressBar";
import { BotShareChart, DailyUsageCharts } from "./UsageCharts";
import {
  botShares, dailySpend, estDollars, formatEstimatedSpend, formatUsageDate, formatUsageShare,
  latestSnapshot, onDemandHistory, payrollDollars, payrollGroup, periodShares, resetPeriods, splitWeekDaysByCycle,
  usageDollars as dollars, weekTotals,
  type ActivityKind, type Share, type UsagePeriod, type UsageSnapshot,
} from "./usage";

const PERIODS: Record<UsagePeriod, string> = {
  this_week: "This week", last_7_days: "Last 7 days", last_30_days: "Last 30 days",
};
const ACTIVITIES: { kind: ActivityKind; label: string }[] = [
  { kind: "routines", label: "Routines" }, { kind: "bot", label: "Woken by bots" },
  { kind: "chats", label: "Chats" }, { kind: "group_chats", label: "Group chats" },
];
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric",
  year: "numeric", hour: "numeric", minute: "2-digit",
});
const et = (iso: string) => `${eastern.format(new Date(iso))} ET`;
const resetDateTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const resetWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" });
const resetTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
});
const share = (value?: Share) => value ? (value.lt1 && value.pct < 1 ? "<1%" : formatUsageShare(value.pct)) : "·";

function dayRange(dates: readonly string[]) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (dates.length > 1 && Date.parse(last) - Date.parse(first) === (dates.length - 1) * 86_400_000) {
    return `${formatUsageDate(first)} – ${formatUsageDate(last)}`;
  }
  return dates.map(formatUsageDate).join(", ");
}

function resetDayNote(end: Date) {
  const weekday = end.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long" });
  const utcWeekday = end.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
  const time = resetTime.format(end);
  const hour = parseInt(time, 10);
  const afternoon = time.endsWith("PM") && (hour === 12 || hour < 6);
  const hoursBeforeReset = Math.round((end.getUTCHours() * 60 + end.getUTCMinutes()) / 60);
  const day = weekday === utcWeekday ? `the ${weekday} reset day` : `the ${utcWeekday} UTC reset date`;
  const ending = weekday === utcWeekday && afternoon ? "that afternoon" : "at the reset";
  return `Day data is by UTC date; ${day} counts toward the period that ends ${ending} (about ${hoursBeforeReset} of its 24 hours are before the ${time} ET reset).`;
}

function age(iso: string, now: Date) {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

export function UsageTab({ visible, now }: { visible: boolean; now: Date }) {
  const [snapshots, setSnapshots] = useState<UsageSnapshot[] | null>(null);
  const [error, setError] = useState("");
  const [weekStart, setWeekStart] = useState<string>();

  useEffect(() => {
    if (!visible) return;
    let pending: AbortController | undefined;
    async function load() {
      if (pending) return;
      const request = new AbortController();
      pending = request;
      try {
        const response = await fetch("/__ab/usage", { signal: request.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        if (!Array.isArray(body?.snapshots)) throw new Error("Invalid usage response.");
        if (!request.signal.aborted) {
          setSnapshots(body.snapshots);
          setError("");
        }
      } catch (failure) {
        if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        pending = undefined;
      }
    }

    // Let StrictMode clean up its first effect before it sends a request.
    const start = window.setTimeout(load, 0);
    const timer = window.setInterval(load, 300_000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      pending?.abort();
    };
  }, [visible]);

  const snap = latestSnapshot(snapshots ?? []);
  const spend = snap && dailySpend(snap);
  const chartDays = spend?.days ?? [];
  const weeklyReset = snap?.weekly.resets_at ?? null;
  const weeks = resetPeriods(chartDays, weeklyReset);
  const newestWeek = weeks.length - 1;
  const selectedWeek = weeks.findIndex(({ start }) => start === weekStart);
  const weekIndex = selectedWeek < 0 ? newestWeek : selectedWeek;
  const week = weeks[weekIndex];
  const resetEnd = week?.resetAligned ? new Date(week.end) : null;
  const isCurrent = week?.current ?? true;
  const days = week?.dates ?? [];
  const selected = snap && spend && week ? periodShares(snap, week, spend) : undefined;
  const weekDays = selected?.days ?? [];
  const dayLabel = dayRange(days);
  const periodUsage = `${formatUsageShare(weekTotals(weekDays).pct)} of this period's usage`;
  let weekLabel = "";
  if (week && resetEnd) {
    const start = resetDateTime.format(new Date(week.start));
    const end = resetDateTime.format(resetEnd);
    weekLabel = isCurrent
      ? `${start} to now: ${periodUsage} (resets ${resetWeekday.format(resetEnd)}, ${end} ET)`
      : `${start} – ${end} ET: ${periodUsage}`;
  } else if (week) {
    weekLabel = `Week of ${formatUsageDate(week.start)} – ${formatUsageDate(week.end)}: ${periodUsage}`;
  }
  const cycleStart = spend?.cycle.start ?? null;
  const { inCycle, preCycle } = splitWeekDaysByCycle(weekDays, cycleStart);
  const cycleDays = inCycle.filter(({ dollars }) => dollars !== null);
  const cycleDateLabel = dayRange(cycleDays.map(({ date }) => date));
  const cycleEstimate = `~${dollars.format(weekTotals(cycleDays).dollars)}`;
  const period = isCurrent ? "this_week" : "last_30_days";
  const breakdownRange = snap?.reports[period]?.range;
  const bots = snap && selected ? botShares(snap, period, selected.bots) : [];
  const payroll = snap && payrollGroup(snap, period, selected?.bots ?? []);
  const about = payroll?.parts.some(({ lt1 }) => lt1) ? "about " : "";
  const payrollSpend = snap && spend ? payrollDollars(snap, spend.cycle) : undefined;

  return (
    <section className="usage" aria-labelledby="usage-heading">
      <h1 id="usage-heading">Usage</h1>
      {error && <p className="empty" role="alert">Could not load usage: {error}</p>}
      {!snapshots && !error && <p className="empty" role="status">Loading usage…</p>}
      {snapshots?.length === 0 && <p className="empty">No usage snapshots yet.</p>}
      {snap && spend && payroll && (
        <>
          <div className="usage-cards">
            <article className="card">
              <h2 className="card-title">Weekly included usage: {snap.weekly.pct_used}% used{snap.weekly.resets_at && `, resets ${et(snap.weekly.resets_at)}`}</h2>
            </article>
            <article className="card">
              <ProgressBar done={snap.on_demand.used} total={snap.on_demand.limit} label="On-demand usage"
                summary={`On-demand: ${dollars.format(snap.on_demand.used)} of ${dollars.format(snap.on_demand.limit)}`} />
              {snap.on_demand.resets_at && <p>Resets {et(snap.on_demand.resets_at)}</p>}
              <p>On-demand covers Grok Bot and Cursor together</p>
            </article>
          </div>
          {week && (
            <div className="settings-actions" role="group" aria-label="Usage week">
              <button className="btn ghost" type="button" aria-label="Previous week" disabled={weekIndex === 0}
                onClick={() => setWeekStart(weeks[weekIndex - 1].start)}>‹</button>
              <span>{weekLabel}</span>
              <button className="btn ghost" type="button" aria-label="Next week" disabled={weekIndex === newestWeek}
                onClick={() => setWeekStart(weekIndex + 1 === newestWeek ? undefined : weeks[weekIndex + 1].start)}>›</button>
              <div className="usage-note">
                <div>{isCurrent
                  ? `Included weekly usage: ${snap.weekly.pct_used}% used${snap.weekly.pct_used >= 100 ? " (cap reached)" : ""}`
                  : "Included weekly usage for this earlier period: not in the report"}</div>
                {cycleDays.length === weekDays.length ? (
                  <div>{cycleEstimate} of the {dollars.format(snap.on_demand.used)} on-demand this billing cycle, for {cycleDateLabel} (est. from daily shares)</div>
                ) : cycleDateLabel && (
                  <div>on-demand $ only for {cycleDateLabel}: {cycleEstimate} (est.)</div>
                )}
                {cycleStart && preCycle.length > 0 && <div>on-demand $ before {formatUsageDate(cycleStart)} unavailable</div>}
                {(!cycleStart || (inCycle.length > 0 && !cycleDays.length)) && <div>On-demand estimate unavailable</div>}
                <div>Days counted: {dayLabel}. {resetEnd ? resetDayNote(resetEnd) : "Day data is by UTC date."}</div>
              </div>
            </div>
          )}
          <DailyUsageCharts key={week?.start} days={weekDays} dayLabel={dayLabel}
            cycleStart={spend.cycle.start} cycleUsed={snap.on_demand.used} />
          <p className="usage-note">Snapshot taken <time dateTime={snap.taken_at}>{et(snap.taken_at)}</time> ({age(snap.taken_at, now)})</p>
          {breakdownRange && bots.length > 0 && (
            <p className="usage-note">Routine and activity splits come from the report's {PERIODS[period]} window ({breakdownRange}), scaled to each bot's share of this period.</p>
          )}
          {bots.length > 0 ? (
            <>
              <article className="card">
                <h2 className="card-title">Payroll vs everything else</h2>
                <p>
                  Payroll: {about}{formatUsageShare(payroll.pct)} · Everything else: {about}{formatUsageShare(payroll.everythingElse)}
                  {payrollSpend !== undefined && ` · ${formatEstimatedSpend(payrollSpend)} (this billing cycle)`}
                </p>
                {payroll.parts.length > 0 && <p>Simon, Tommy, Paladin, Six payroll routines and Tyrol payroll routines (driver, sync from dev, payroll-dev watches): {payroll.parts.map((part) => `${part.name} (${share(part)})`).join(", ")}</p>}
              </article>
              <h2>Share by bot</h2>
              <BotShareChart bots={bots} />
              <p className="usage-note" id="usage-estimate">Dollar estimates use each bot’s share of usage on billing-cycle days. On-demand includes Cursor usage.</p>
              <div className="tier3-wrap">
                <table className="tier3-table" aria-label="Share by bot" aria-describedby="usage-estimate">
                  <thead>
                    <tr><th>Bot</th><th>Share</th>{ACTIVITIES.map(({ kind, label }) => <th key={kind}>{label}</th>)}<th>est.</th></tr>
                  </thead>
                  <tbody>
                    {bots.map((bot) => {
                      const estimate = estDollars(snap, bot.bot, spend.cycle);
                      return (
                        <tr key={bot.bot}>
                          <th scope="row">
                            <details>
                              <summary>{bot.bot}</summary>
                              {bot.routines.length || bot.notFromRoutine ? <ul className="usage-routines">
                                {bot.notFromRoutine && <li className="usage-nonroutine">{bot.notFromRoutine.name} {share(bot.notFromRoutine)}</li>}
                                {bot.routines.map((routine) => (
                                  <li key={routine.name}>{routine.name} {share(routine)}{routine.cadence && ` · ${routine.cadence}`}</li>
                                ))}
                              </ul> : <p>No routine rows reported.</p>}
                            </details>
                          </th>
                          <td>{bot.pct > 0 ? formatUsageShare(bot.pct) : <span title="Too small for the usage report to measure in this period">~0%</span>}</td>
                          {ACTIVITIES.map(({ kind }) => <td key={kind}>{share(bot.activity?.find((activity) => activity.kind === kind))}</td>)}
                          <td>{estimate ? <span title={estimate.period === "last_30_days" ? "Billing-cycle estimate" : PERIODS[estimate.period]}>{dollars.format(estimate.dollars)}
                            {estimate.period !== "last_30_days" && <small>{PERIODS[estimate.period]}</small>}</span> : "·"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : <p className="empty">No bot breakdown for this period.</p>}
          <h2>Daily trend</h2>
          {days.length > 0 ? (
            <div className="tier3-wrap">
              <table className="tier3-table usage-trend" aria-label="Daily trend">
                <thead>
                  <tr><th>Bot</th>{days.map((day) => (
                    <th key={day}>{formatUsageDate(day)}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {selected?.bots.map(({ bot, days: cells }) => (
                    <tr key={bot}>
                      <th scope="row">{bot}</th>
                      {days.map((day) => {
                        const cell = cells.find(({ date }) => date === day);
                        return (
                          <td key={day}>
                            {cell ? formatUsageShare(cell.pct) : "·"}
                            {cell && <span className="usage-day-bar" aria-hidden="true" style={{ width: `${cell.pct}%` }} />}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="empty">No daily breakdown yet.</p>}
          <h2>On-demand $ history</h2>
          <div className="tier3-wrap">
            <table className="tier3-table" aria-label="On-demand history">
              <thead><tr><th>Snapshot</th><th>Used</th><th>Limit</th><th>% used</th></tr></thead>
              <tbody>
                {onDemandHistory(snapshots ?? []).map(({ taken_at, used, limit, pct_used }) => (
                  <tr key={taken_at}>
                    <th scope="row"><time dateTime={taken_at}>{et(taken_at)}</time></th>
                    <td>{dollars.format(used)}</td><td>{dollars.format(limit)}</td><td>{Math.round(pct_used)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="usage-note">Who-wakes-whom counts are not on this board yet.</p>
        </>
      )}
    </section>
  );
}
