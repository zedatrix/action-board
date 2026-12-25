import { useState, type MouseEvent } from "react";
import {
  formatEstimatedSpend, formatUsageDate, formatUsageShare, spendGroup, spendGroups, usageDollars,
  type periodShares,
} from "./usage";

const colors = {
  Simon: "var(--fuchsia)", Tommy: "#ff6fae", Paladin: "#c58cff",
  Tyrol: "var(--cobalt)", Six: "var(--warn-line)", Cally: "var(--low-text)", "Other bots": "var(--low-line)",
};
const barColors = { ...colors, Tommy: colors.Simon, Paladin: colors.Simon };
const descriptions = {
  Simon: "RowsOne Payroll Engineer",
  Tommy: "Payroll Lead Developer",
  Paladin: "Payroll Reviewer (Allen's payroll review bot)",
  Tyrol: "RowsOne Fullstack Engineer",
  Six: "chief of staff and routines",
  Cally: "QA reviews",
  "Other bots": "every other bot",
};
type ChartDays = ReturnType<typeof periodShares>["days"];
type Segment = ChartDays[number]["segments"][number];

export function DailyUsageCharts({ days, dayLabel, cycleStart, cycleUsed }: {
  days: ChartDays;
  dayLabel: string;
  cycleStart: string | null;
  cycleUsed: number;
}) {
  if (!days.length) return null;
  const cycleDate = cycleStart && formatUsageDate(cycleStart);
  const spendCaption = cycleDate
    ? `Daily estimates allocate on-demand $ this billing cycle (since ${cycleDate}, ${usageDollars.format(cycleUsed)}) by daily usage share. Includes Cursor usage. The full UTC day of ${cycleDate} is included.`
    : "On-demand spend estimates require a billing-cycle start date.";

  return (
    <div className="usage-chart-row">
      <DailyLineChart days={days} unit="pct" title="Daily share of this period's usage" formatTotal={formatUsageShare}
        formatValue={formatUsageShare}
        caption={`Each day's value is its share of this period's usage (days ${dayLabel}); the period adds to 100%. The usage report gives whole percents, so values are approximate.`} />
      <DailyLineChart days={days} unit="dollars" title="Daily estimated spend" formatTotal={formatEstimatedSpend}
        formatValue={(value, segment) => segment ? formatEstimatedSpend(value) : usageDollars.format(value)}
        caption={spendCaption} cycleStart={cycleStart} />
    </div>
  );
}

function DailyLineChart({ days, unit, title, formatTotal, formatValue, caption, cycleStart }: {
  days: ChartDays;
  unit: "dollars" | "pct";
  title: string;
  formatTotal: (value: number) => string;
  formatValue: (value: number, segment?: Segment) => string;
  caption: string;
  cycleStart?: string | null;
}) {
  const [hover, setHover] = useState<{ groupIndex: number; dayIndex: number; x: number; y: number }>();
  const peak = Math.max(0, ...days.flatMap(({ segments }) => segments.map((segment) => segment[unit] ?? 0)));
  const step = Math.max(1, Math.ceil(peak / 3));
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const tick = Math.ceil(step / magnitude) * magnitude;
  const width = 700;
  const left = 120;
  const right = 680;
  const baseline = 172;
  const scale = 156 / (tick * 3);
  const slot = (right - left) / days.length;
  const dayX = (index: number) => left + (index + 0.5) * slot;
  const paths = spendGroups.flatMap((group, groupIndex) => {
    const points = days.flatMap(({ segments }, index) => {
      const value = segments[groupIndex][unit];
      return value === null ? [] : [`${dayX(index)},${baseline - value * scale}`];
    });
    if (!points.length) return [];
    if (points.length === 1) points.push(points[0]);
    return [{ group, path: `M ${points.join(" L ")}` }];
  });

  function showHover(event: MouseEvent<SVGElement>) {
    const rect = event.currentTarget.closest("svg")!.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const chartX = x * width / (rect.width || width);
    const dayIndex = Math.max(0, Math.min(days.length - 1, Math.floor((chartX - left) / slot)));
    const group = (event.target as Element).getAttribute("data-group");
    const groupIndex = spendGroups.findIndex((name) => name === group);
    setHover({ groupIndex, dayIndex, x, y: event.clientY - rect.top });
  }

  const hoveredDay = hover && days[hover.dayIndex];
  const day = hoveredDay ?? days[days.length - 1];
  const segment = hoveredDay && hover && hoveredDay.segments[hover.groupIndex];
  const segmentValue = segment?.[unit];
  const date = formatUsageDate(day.date);
  const dayValue = day[unit];
  const total = dayValue === null ? null : formatTotal(dayValue);
  const readout = total !== null ? `total ${total}`
    : cycleStart && day.date < cycleStart ? "before this billing cycle" : "estimate unavailable";
  return (
    <figure className="card usage-chart">
      <h2 className="card-title">{title}</h2>
      <div className="usage-plot">
        <svg viewBox={`0 0 ${width} 196`} role="img" aria-label={title}
          onMouseMove={showHover} onMouseLeave={() => setHover(undefined)}>
          <rect x={left} y={16} width={right - left} height={baseline - 16} fill="transparent" />
          {[0, 1, 2, 3].map((index) => {
            const value = index * tick;
            const y = baseline - value * scale;
            return <g key={index}>
              <line x1={left} x2={right} y1={y} y2={y} stroke="var(--border)" />
              <text x={left - 8} y={y} dy=".35em" textAnchor="end">{formatValue(value)}</text>
            </g>;
          })}
          {days.map(({ date }, index) => (
            <text key={date} x={dayX(index)} y={191} textAnchor="middle">{formatUsageDate(date)}</text>))}
          {paths.map(({ group, path }, index) => (
            <path key={group} className="usage-line" d={path} fill="none" stroke={colors[group]}
              strokeWidth={hover?.groupIndex === index ? 3 : 1.5} strokeLinecap="round" vectorEffect="non-scaling-stroke"
              opacity={segment && hover?.groupIndex !== index ? 0.25 : 1} />
          ))}
          {paths.map(({ group, path }) => (
            <path key={group} data-group={group} d={path} fill="none" stroke="transparent" strokeWidth={14}
              strokeLinecap="round" vectorEffect="non-scaling-stroke" pointerEvents="stroke"
              onMouseEnter={showHover}
              onMouseLeave={() => setHover((current) => current && { ...current, groupIndex: -1 })} />
          ))}
        </svg>
        <div className="usage-note usage-plot-total">{date} · {readout}</div>
        {hover && segment && segmentValue != null && (
          <div className="card usage-chart-tooltip" role="tooltip"
            style={{ left: `clamp(0px, ${hover.x}px, 100% - 240px)`, top: hover.y + 12 }}>
            {segment.group} · {descriptions[segment.group]} · {date}: {formatValue(segmentValue, segment)} · day total {total}
          </div>
        )}
      </div>
      <ul className="usage-chart-legend">
        {spendGroups.map((group) => <li key={group}><span style={{ background: colors[group] }} />{group}</li>)}
      </ul>
      <figcaption className="usage-note">{caption}</figcaption>
    </figure>
  );
}

export function BotShareChart({ bots }: { bots: { bot: string; pct: number }[] }) {
  const barStart = 312;
  const barWidth = 340;
  return (
    <div className="card usage-chart tier3-wrap">
      <svg viewBox={`0 0 700 ${bots.length * 23}`} role="img" aria-label="Share by bot">
        {bots.map(({ bot, pct }, index) => (
          <g key={bot} transform={`translate(0 ${index * 23})`}>
            <text x={0} y={15}>{bot}</text>
            <rect x={barStart} y={5} width={barWidth} height={12} fill="var(--surface-2)" />
            <rect x={barStart} y={5} width={barWidth * pct / 100} height={12} fill={barColors[spendGroup(bot)]} />
            <text x={700} y={15} textAnchor="end">{formatUsageShare(pct)}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
