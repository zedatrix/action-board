// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { payroll } from "../src/data/payroll";
import type { PayrollCounts } from "../src/data/types";
import { etTime, payrollTotals } from "../src/payroll";
import { PayrollTab } from "../src/PayrollTab";
import { ProgressBar } from "../src/ProgressBar";


afterEach(cleanup);

const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);

describe("payroll.ts", () => {
  it("holds 12 milestones whose done + left = total and in_progress <= left", () => {
    expect(payroll.milestones).toHaveLength(12);
    for (const m of payroll.milestones) {
      expect(m.done + m.left).toBe(m.total);
      expect(m.in_progress).toBeLessThanOrEqual(m.left);
      expect(m.url).toMatch(new RegExp(`^https://linear\\.app/rows(?:one)?/issue/${m.id}$`));
    }
    expect(payroll.parent).toEqual({ id: "ROWS-2628", url: expect.stringMatching(/^https:\/\/linear\.app\/rows(?:one)?\/issue\/ROWS-2628$/) });
  });

  it("sums each column over the milestones", () => {
    const rows = [
      { done: 1, in_progress: 0, left: 2, total: 3 },
      { done: 4, in_progress: 1, left: 1, total: 5 },
    ];
    expect(payrollTotals(rows)).toEqual({ done: 5, in_progress: 1, left: 3, total: 8 });
  });
});

describe("etTime", () => {
  it("formats in Eastern time with a plain space before PM", () => {
    expect(etTime("2026-11-23T18:35:00Z")).toBe("Nov 23, 2026, 1:35 PM ET");
    expect(etTime("2026-07-04T04:05:00Z")).toBe("Jul 4, 2026, 12:05 AM ET");
  });
  it("shows an unparseable stamp as written", () => {
    expect(etTime("soon")).toBe("soon");
  });
});

describe("PayrollTab", () => {
  it("renders one row per milestone and a bold total row summed from them", () => {
    render(<PayrollTab />);
    const table = screen.getByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["Milestone", "Done", "In progress", "Left", "Total"]);
    const rows = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
    expect(rows).toHaveLength(12);
    // From the live file, so a payroll-refresh does not break the test.
    const counts = (c: PayrollCounts) => [c.done, c.in_progress, c.left, c.total].map(String);
    expect(cells(rows[0])).toEqual(counts(payroll.milestones[0]));
    expect(cells(rows[2])).toEqual(counts(payroll.milestones[2]));
    const totalRow = within(table.querySelector("tfoot")!).getByRole("row");
    const header = within(totalRow).getByRole("rowheader");
    const totals = payrollTotals(payroll.milestones);
    const { done, total } = totals;
    const percent = total ? Math.round(100 * done / total) : 0;
    expect(header.textContent).toMatch(/^All milestones/);
    expect(within(header).getByRole("progressbar", { name: "All milestones progress" })).toBeTruthy();
    expect(within(header).getByText(`${done} of ${total} done (${percent}%)`)).toBeTruthy();
    expect(cells(totalRow)).toEqual(counts(totals));
    expect(totalRow.className).toBe("payroll-total");
  });

  it("links each milestone name, with its ticket id, to Linear in a new tab", () => {
    render(<PayrollTab />);
    const rows = screen.getByRole("table").querySelectorAll<HTMLTableRowElement>("tbody tr");
    payroll.milestones.forEach((m, n) => {
      const link = within(rows[n]).getByRole("link");
      expect(link.textContent).toBe(`${m.key} ${m.title}${m.id}`);
      expect(link.getAttribute("href")).toBe(m.url);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener");
    });
    const m1 = within(screen.getByRole("table")).getByRole("link", { name: /M1 NCS connection and links/ });
    expect(m1.querySelector(".payroll-name")!.textContent).toBe("M1 NCS connection and links");
    expect(m1.querySelector(".payroll-id")!.textContent).toBe("ROWS-5231");
  });

  it("puts milestones beside Testable with Pull requests full width below", () => {
    const { container } = render(<PayrollTab />);
    const main = container.querySelector("main.payroll")!;
    const kids = Array.from(main.children).map((c) => c.className);
    expect(kids).toEqual(["payroll-milestones", "project-details", "project-prs"]);
    const details = main.querySelector(".project-details")!;
    expect(Array.from(details.children, (c) => c.className)).toEqual(["testable"]);
    expect(main.lastElementChild?.getAttribute("data-section")).toBe("payroll-prs");
    expect(main.querySelector(".payroll-milestones table")).toBeTruthy();
  });

  it("shows the counting note and the last update in Eastern time", () => {
    render(<PayrollTab />);
    expect(screen.getByText(/Left includes in progress\. Duplicate and canceled tickets excluded\./)).toBeTruthy();
    const time = document.querySelector("time")!;
    expect(time.textContent).toBe(etTime(payroll.updated_at));
    expect(time.getAttribute("dateTime")).toBe(payroll.updated_at);
    expect(time.parentElement!.textContent).toContain(`Last updated ${etTime(payroll.updated_at)}`);
  });
});

describe("ProgressBar", () => {
  it.each([
    [0, 0, 0],
    [2, 3, 67],
    [1, 3, 33],
  ])("shows %i of %i done as %i%%", (done, total, percent) => {
    render(<ProgressBar done={done} total={total} label="All milestones progress" />);
    const progress = `${done} of ${total} done (${percent}%)`;
    expect(screen.getByText(progress)).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "All milestones progress" }).getAttribute("aria-valuetext")).toBe(progress);
  });
});
