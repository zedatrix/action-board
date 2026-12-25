import type { TestableItem } from "./data/types";

export const TESTABLE_ORIGIN = "https://payroll-dev.rowstest.com";
export const LINEAR_ISSUE = "https://linear.app/rows/issue/";
export const NEW_MS = 24 * 60 * 60 * 1000;

// A page path opens on payroll-dev; a full URL is used as written.
export const whereHref = (where: string) => (where.startsWith("/") ? TESTABLE_ORIGIN + where : where);

// Added within the last 24 hours. An unparseable added_at is never new.
export const isNew = (addedAt: string, now: Date) => now.getTime() - Date.parse(addedAt) < NEW_MS;

const ET = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function testableSince(iso?: string): string | null {
  const t = Date.parse(iso ?? "");
  return Number.isNaN(t) ? null : `${ET.format(t).replace(/[  ]/g, " ")} ET`;
}

// Newest added_at first; unparseable stamps last; ties keep the file's order.
export function newestFirst(items: TestableItem[]): TestableItem[] {
  const at = (i: TestableItem) => {
    const t = Date.parse(i.added_at);
    return Number.isNaN(t) ? -Infinity : t;
  };
  return [...items].sort((a, b) => (at(a) === at(b) ? 0 : at(b) > at(a) ? 1 : -1));
}
