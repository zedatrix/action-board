import type { PayrollCounts } from "./data/types";

export const PROJECT_COUNTS_NOTE = "Left includes in progress. Duplicate and canceled tickets excluded.";

export const PAYROLL_COLUMNS: { key: keyof PayrollCounts; label: string }[] = [
  { key: "done", label: "Done" },
  { key: "in_progress", label: "In progress" },
  { key: "left", label: "Left" },
  { key: "total", label: "Total" },
];

export const progressSummary = ({ done, total }: Pick<PayrollCounts, "done" | "total">) => `${done} of ${total} done`;

// The "All milestones" row: each column summed over the milestones.
export function payrollTotals(rows: PayrollCounts[]): PayrollCounts {
  const sum = (k: keyof PayrollCounts) => rows.reduce((n, r) => n + r[k], 0);
  return { done: sum("done"), in_progress: sum("in_progress"), left: sum("left"), total: sum("total") };
}

const ET = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// "Nov 23, 2026, 1:35 PM ET". Newer ICU puts a narrow no-break space before AM/PM; show a plain space.
// An unparseable stamp is shown as written.
export function etTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : `${ET.format(t).replace(/[  ]/g, " ")} ET`;
}
