// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { payrollTestable } from "../src/data/payroll-testable";
import type { PayrollMilestone, TestableItem } from "../src/data/types";
import { etTime } from "../src/payroll";
import { PayrollTab } from "../src/PayrollTab";
import { TestableSection } from "../src/TestableSection";
import { testableSince } from "../src/testable";
import { NOW_MS } from "../src/useNow";


const NOW = "2026-11-24T15:00:00.000Z";
const hoursAgo = (h: number) => new Date(Date.parse(NOW) - h * 3600_000).toISOString();

const milestones: PayrollMilestone[] = [
  { key: "M8", id: "ROWS-5684", title: "Approvals, notes and documents", url: "https://linear.app/rows/issue/ROWS-5684", done: 6, in_progress: 1, left: 26, total: 32 },
];
const item = (ticket: string, added_at: string, extra: Partial<TestableItem> = {}): TestableItem => ({
  title: `Item ${ticket}`,
  where: "/payroll/123/documents",
  how_to_test: "Open a payroll and click Documents.",
  milestone: "ROWS-5684",
  ticket,
  pr_url: `https://github.com/ROWSHR/rows-frontend/pull/${ticket.slice(5)}`,
  added_at,
  ...extra,
});
const show = (items: TestableItem[], updated_at = NOW) => render(<TestableSection testable={{ updated_at, items }} milestones={milestones} view="Payroll project" />);
const rows = () => [...document.querySelectorAll<HTMLElement>(".testable-item")];
const titles = () => rows().map((r) => r.querySelector(".testable-title")!.textContent);
const badged = () => rows().filter((r) => r.querySelector(".testable-new")).map((r) => r.dataset.ticket);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("payroll-testable.ts", () => {
  it("holds an updated_at stamp and an items list", () => {
    expect(Date.parse(payrollTestable.updated_at)).not.toBeNaN();
    expect(Array.isArray(payrollTestable.items)).toBe(true);
  });
});

describe("testableSince", () => {
  it("formats in Eastern time, including the previous calendar day", () => {
    expect(testableSince("2026-12-04T03:30:00Z")).toBe("Dec 3, 10:30 PM ET");
  });

  it("returns null for an unparseable stamp", () => {
    expect(testableSince("garbage")).toBeNull();
  });
});

describe("TestableSection", () => {
  it("shows the heading, the last update in Eastern time and the empty state", () => {
    show([], "2026-11-23T18:35:00.000Z");
    expect(screen.getByRole("heading", { name: /Testable in the UI/ }).textContent).toBe("Testable in the UI 0");
    const time = document.querySelector(".testable time")!;
    expect(time.textContent).toBe("Nov 23, 2026, 1:35 PM ET");
    expect(time.parentElement!.textContent).toBe("Last updated Nov 23, 2026, 1:35 PM ET");
    expect(screen.getByText("Nothing testable yet.")).toBeTruthy();
    expect(document.querySelector(".testable-list")).toBeNull();
  });

  it("shows when an item became testable if its timestamp is present", () => {
    const testable_at = "2026-12-04T18:12:00Z";
    show([item("ROWS-1", hoursAgo(1), { testable_at }), item("ROWS-2", hoursAgo(2))]);
    const [a, b] = rows();
    const time = within(a).getByText("Dec 4, 1:12 PM ET");
    expect(time.getAttribute("datetime")).toBe(testable_at);
    expect(time.parentElement!.textContent).toBe("Testable since Dec 4, 1:12 PM ET");
    expect(b.textContent).not.toContain("Testable since");
  });

  it("lists newest added_at first, unparseable stamps last, ties in file order", () => {
    show([item("ROWS-1", hoursAgo(50)), item("ROWS-2", "soon"), item("ROWS-3", hoursAgo(2)), item("ROWS-4", hoursAgo(50)), item("ROWS-5", hoursAgo(30))]);
    expect(titles()).toEqual(["Item ROWS-3", "Item ROWS-5", "Item ROWS-1", "Item ROWS-4", "Item ROWS-2"]);
    expect(screen.getByRole("heading", { name: /Testable in the UI/ }).textContent).toBe("Testable in the UI 5");
    expect(screen.queryByText("Nothing testable yet.")).toBeNull();
  });

  it("badges items added within 24 hours: 23h is new, 25h is not, and the badge ages out on the clock", () => {
    show([item("ROWS-23", hoursAgo(23)), item("ROWS-25", hoursAgo(25)), item("ROWS-1", hoursAgo(0))]);
    expect(badged()).toEqual(["ROWS-1", "ROWS-23"]);
    expect(rows()[0].querySelector(".testable-new")!.textContent).toBe("new");

    // Two hours later the 23-hour item is 25 hours old: no new data, no re-render from outside.
    act(() => void vi.advanceTimersByTime(2 * 3600_000 + NOW_MS));
    expect(badged()).toEqual(["ROWS-1"]);
  });

  it("links where, milestone, ticket and PR in a new tab", () => {
    show([
      item("ROWS-6001", hoursAgo(1), { title: "Payroll documents modal" }),
      item("ROWS-6002", hoursAgo(2), { where: "https://payroll-dev.rowstest.com/payroll?tab=docs", milestone: "ROWS-9999" }),
    ]);
    const [a, b] = rows();
    expect(a.querySelector(".testable-how")!.textContent).toBe("Open a payroll and click Documents.");
    const links = (r: HTMLElement) => within(r).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]);
    expect(links(a)).toEqual([
      ["/payroll/123/documents", "https://payroll-dev.rowstest.com/payroll/123/documents"],
      ["M8 Approvals, notes and documents", "https://linear.app/rows/issue/ROWS-5684"],
      ["ROWS-6001", "https://linear.app/rows/issue/ROWS-6001"],
      ["PR", "https://github.com/ROWSHR/rows-frontend/pull/6001"],
    ]);
    // A full URL is used as written; a milestone not in payroll.ts shows its raw id.
    expect(links(b)).toEqual([
      ["https://payroll-dev.rowstest.com/payroll?tab=docs", "https://payroll-dev.rowstest.com/payroll?tab=docs"],
      ["ROWS-9999", "https://linear.app/rows/issue/ROWS-9999"],
      ["ROWS-6002", "https://linear.app/rows/issue/ROWS-6002"],
      ["PR", "https://github.com/ROWSHR/rows-frontend/pull/6002"],
    ]);
    for (const l of [...within(a).getAllByRole("link"), ...within(b).getAllByRole("link")]) {
      expect(l.getAttribute("target")).toBe("_blank");
      expect(l.getAttribute("rel")).toBe("noopener");
    }
  });
});

describe("PayrollTab", () => {
  it("shows Testable in the UI below the milestone table, from payroll-testable.ts", () => {
    render(<PayrollTab />);
    const table = screen.getByRole("table");
    const section = screen.getByRole("region", { name: /Testable in the UI/ });
    expect(table.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section).getByText(etTime(payrollTestable.updated_at))).toBeTruthy();
    expect(section.querySelectorAll(".testable-item")).toHaveLength(payrollTestable.items.length);
  });
});
