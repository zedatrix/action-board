// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Tabs from "../src/Tabs";
import { UsageTab } from "../src/UsageTab";
import usage from "./fixtures/usage-20261207.json";
import monthlyUsage from "./fixtures/usage-20261207-1512.json";

const shareChartTitle = "Daily share of this period's usage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it("keeps the shared tab bar at the top while scrolling", () => {
  const tabs = readFileSync("src/styles.css", "utf8").match(/^\.tabs\s*\{([^}]+)\}/m)?.[1];
  expect(tabs).toMatch(/position:\s*sticky;/);
  expect(tabs).toMatch(/\btop:\s*0;/);
});

it("loads the snapshot on open and shows spend and routines", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    url === "/__ab/usage" ? Response.json(usage) : new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("EventSource", undefined);
  render(<Tabs />);
  expect(fetcher).not.toHaveBeenCalledWith("/__ab/usage", expect.anything());
  fireEvent.click(screen.getByRole("tab", { name: "Usage" }));
  expect(await screen.findByText(/Weekly included usage: 100% used, resets Tue.*3:22 PM ET/)).toBeTruthy();
  expect(screen.getByText("On-demand: $7,201 of $8,000 (90%)")).toBeTruthy();
  expect(screen.getByText("On-demand covers Grok Bot and Cursor together")).toBeTruthy();
  expect(screen.getByText(/Payroll: about 19\.57% · Everything else: about 80\.43%/)).toBeTruthy();
  expect(screen.getByRole("img", { name: shareChartTitle })).toBeTruthy();

  const table = within(screen.getByRole("table", { name: "Share by bot" }));
  expect(table.getByRole("columnheader", { name: "est." })).toBeTruthy();
  const six = table.getByText("Six", { selector: "summary" });
  fireEvent.click(six);
  expect(within(six.closest("tr")!).getByText(/^Payroll example routine 31 0.98% · about 240 runs/)).toBeTruthy();
  const tyrol = table.getByText(/^Tyrol/, { selector: "summary" });
  fireEvent.click(tyrol);
  const row = within(tyrol.closest("tr")!);
  expect(row.getByText("Not from a routine 19.73%")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
  expect(row.getByText("43.75%")).toBeTruthy();
});

it("uses one week picker for both charts and switches the breakdown report for older weeks", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(monthlyUsage)));
  render(<UsageTab visible now={new Date("2026-12-07T20:15:00Z")} />);

  const currentLabel = "Dec 1, 3:22 PM to now: 100% of this period's usage (resets Tue, Dec 8, 3:22 PM ET)";
  const resetNote = "Day data is by UTC date; the Tuesday reset day counts toward the period that ends that afternoon (about 20 of its 24 hours are before the 3:22 PM ET reset).";
  expect(await screen.findByText(currentLabel)).toBeTruthy();
  const picker = within(screen.getByRole("group", { name: "Usage week" }));
  expect(picker.getByText("Included weekly usage: 100% used (cap reached)")).toBeTruthy();
  expect(picker.getByText("~$5,696 of the $7,495 on-demand this billing cycle, for Dec 2 – Dec 7 (est. from daily shares)")).toBeTruthy();
  expect(picker.getByText(`Days counted: Dec 2 – Dec 7. ${resetNote}`)).toBeTruthy();
  const currentBreakdownNote = "Routine and activity splits come from the report's This week window (Dec 1 – Dec 7, UTC), scaled to each bot's share of this period.";
  expect(screen.getByText(currentBreakdownNote)).toBeTruthy();
  const previous = screen.getByRole<HTMLButtonElement>("button", { name: "Previous week" });
  const next = screen.getByRole<HTMLButtonElement>("button", { name: "Next week" });
  expect(next.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: /^(This week|Last 7 days)$/ })).toBeNull();
  const charts = () => screen.getAllByRole("img", { name: /^Daily (share of this period's usage|estimated spend)$/ });
  expect(charts().map((chart) => chart.getAttribute("aria-label"))).toEqual([shareChartTitle, "Daily estimated spend"]);
  for (const chart of charts()) {
    expect(within(chart).getAllByText(/^Dec \d+$/).map((label) => label.textContent))
      .toEqual(["Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6", "Dec 7"]);
  }
  const shares = within(screen.getByRole("img", { name: "Share by bot" }));
  const shareTable = screen.getByRole("table", { name: "Share by bot" });
  const trend = screen.getByRole("table", { name: "Daily trend" });
  function expectPeriodTables(tyrolShare: string, dates: string[]) {
    expect(shares.getByText(tyrolShare)).toBeTruthy();
    const tyrolRow = within(shareTable).getByText(/^Tyrol/, { selector: "summary" }).closest("tr")!;
    expect(within(tyrolRow).getAllByRole("cell")[0].textContent).toBe(tyrolShare);
    expect(within(trend).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Bot", ...dates]);
    const displayedShares = within(trend).getAllByRole("cell").map((cell) => parseFloat(cell.textContent!))
      .filter((pct) => pct > 0);
    const trendTotal = displayedShares.reduce((sum, pct) => sum + pct, 0);
    expect(Math.abs(trendTotal - 100)).toBeLessThan(displayedShares.length * 0.005);
    const figures = charts().map((chart) => within(chart.closest("figure")!));
    for (const surface of [picker, within(shareTable), within(trend), shares, ...figures]) {
      expect(surface.queryByText(/30 days/i)).toBeNull();
      expect(surface.queryByTitle(/30 days/i)).toBeNull();
    }
  }
  expectPeriodTables("31.58%", ["Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6", "Dec 7"]);

  fireEvent.click(previous);
  expect(picker.getByText("Nov 24, 3:22 PM – Dec 1, 3:22 PM ET: 100% of this period's usage")).toBeTruthy();
  expect(picker.getByText("Included weekly usage for this earlier period: not in the report")).toBeTruthy();
  expect(picker.getByText("on-demand $ only for Nov 29 – Dec 1: ~$1,799 (est.)")).toBeTruthy();
  expect(picker.getByText("on-demand $ before Nov 29 unavailable")).toBeTruthy();
  expect(picker.getByText(`Days counted: Nov 25 – Dec 1. ${resetNote}`)).toBeTruthy();
  expect(screen.queryByText(currentBreakdownNote)).toBeNull();
  expect(picker.queryByText(/Week total/)).toBeNull();
  const earlierBreakdownNote = "Routine and activity splits come from the report's Last 30 days window (Nov 7 – Dec 7, UTC), scaled to each bot's share of this period.";
  expect(screen.getByText(earlierBreakdownNote)).toBeTruthy();
  expectPeriodTables("45.16%", ["Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29", "Nov 30", "Dec 1"]);
  expect(within(charts()[0].closest("figure")!).getByText("Dec 1 · total 12.9%")).toBeTruthy();
  for (const chart of charts()) {
    expect(within(chart).getAllByText(/^(Nov|Dec) \d+$/).map((label) => label.textContent))
      .toEqual(["Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29", "Nov 30", "Dec 1"]);
    expect(within(chart.closest("figure")!).getByText(/^Dec 1 · total /)).toBeTruthy();
  }
  fireEvent.click(next);
  expect(screen.getByText(currentLabel)).toBeTruthy();
  expect(screen.queryByText(earlierBreakdownNote)).toBeNull();
  for (let index = 0; index < 4; index++) fireEvent.click(previous);
  expect(screen.getByText("Nov 3, 3:22 PM – Nov 10, 3:22 PM ET: 100% of this period's usage")).toBeTruthy();
  expect(picker.getByText("on-demand $ before Nov 29 unavailable")).toBeTruthy();
  expect(picker.queryByText(/~\$/)).toBeNull();
  expect(previous.disabled).toBe(true);
  for (const chart of charts()) {
    expect(within(chart).getAllByText(/^Nov \d+$/).map((label) => label.textContent)).toEqual(["Nov 7", "Nov 8", "Nov 9", "Nov 10"]);
  }
  expect(charts()[1].querySelectorAll(".usage-line")).toHaveLength(0);
});

it("shows each chart's daily total at rest, over the plot, and in the line tooltip", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(monthlyUsage)));
  render(<UsageTab visible now={new Date("2026-12-07T20:15:00Z")} />);

  const daily = await screen.findByRole("img", { name: "Daily estimated spend" });
  const dailyShare = screen.getByRole("img", { name: shareChartTitle });
  expect(within(daily).getByText("$600")).toBeTruthy();
  expect(within(dailyShare).getByText("12%")).toBeTruthy();
  for (const chart of [daily, dailyShare]) {
    expect(chart.querySelectorAll(".usage-line")).toHaveLength(7);
    const legend = within(chart.closest("figure")!).getAllByRole("listitem");
    expect(legend.map((item) => item.textContent)).toEqual(["Simon", "Tommy", "Paladin", "Tyrol", "Six", "Cally", "Other bots"]);
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({ left: 20, top: 10, width: 350 } as DOMRect);
    for (const [group, description] of [
      ["Simon", "RowsOne Payroll Engineer"], ["Tommy", "Payroll Lead Developer"], ["Paladin", "Payroll Reviewer"],
    ]) {
      const hitPath = chart.querySelector(`[data-group="${group}"]`)!;
      fireEvent.mouseEnter(hitPath, { clientX: 250, clientY: 45 });
      expect(screen.getByRole("tooltip").textContent).toContain(`${group} · ${description}`);
      fireEvent.mouseLeave(hitPath);
    }
  }

  const spendFigure = within(daily.closest("figure")!);
  const shareFigure = within(dailyShare.closest("figure")!);
  expect(spendFigure.getByText(/since Nov 29, \$7,495.*full UTC day of Nov 29 is included/)).toBeTruthy();
  expect(shareFigure.getByText("Each day's value is its share of this period's usage (days Dec 2 – Dec 7); the period adds to 100%. The usage report gives whole percents, so values are approximate.")).toBeTruthy();
  expect(spendFigure.getByText("Dec 7 · total ~$749 est.")).toBeTruthy();
  expect(shareFigure.getByText("Dec 7 · total 13.16%")).toBeTruthy();
  fireEvent.mouseMove(daily, { clientX: 181, clientY: 45 });
  expect(spendFigure.getByText("Dec 4 · total ~$1,799 est.")).toBeTruthy();
  fireEvent.mouseMove(dailyShare, { clientX: 181, clientY: 45 });
  expect(shareFigure.getByText("Dec 4 · total 31.58%")).toBeTruthy();
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.mouseMove(dailyShare, { clientX: 232, clientY: 45 });
  expect(shareFigure.getByText("Dec 5 · total 15.79%")).toBeTruthy();
  fireEvent.mouseLeave(dailyShare);
  expect(shareFigure.getByText("Dec 7 · total 13.16%")).toBeTruthy();

  const tyrolSpend = daily.querySelector('[data-group="Tyrol"]')!;
  fireEvent.mouseEnter(tyrolSpend, { clientX: 181, clientY: 45 });
  expect(screen.getByRole("tooltip").textContent).toBe("Tyrol · RowsOne Fullstack Engineer · Dec 4: ~$600 est. · day total ~$1,799 est.");
  expect(daily.querySelectorAll('.usage-line[opacity="0.25"]')).toHaveLength(6);
  expect(daily.querySelectorAll('.usage-line[stroke-width="3"]')).toHaveLength(1);
  fireEvent.mouseMove(tyrolSpend, { clientX: 232, clientY: 45 });
  expect(screen.getByRole("tooltip").textContent).toContain("Dec 5: ~$150 est.");
  expect(spendFigure.getByText("Dec 5 · total ~$899 est.")).toBeTruthy();
  fireEvent.mouseLeave(tyrolSpend);
  expect(screen.queryByRole("tooltip")).toBeNull();

  const tyrolShare = dailyShare.querySelector('[data-group="Tyrol"]')!;
  fireEvent.mouseMove(tyrolShare, { clientX: 181, clientY: 45 });
  expect(screen.getByRole("tooltip").textContent).toBe("Tyrol · RowsOne Fullstack Engineer · Dec 4: 10.53% · day total 31.58%");
  fireEvent.mouseLeave(tyrolShare);
  const otherShare = dailyShare.querySelector('[data-group="Other bots"]')!;
  fireEvent.mouseEnter(otherShare, { clientX: 130, clientY: 45 });
  expect(screen.getByRole("tooltip").textContent).toBe("Other bots · every other bot · Dec 3: 0% · day total 15.79%");
  fireEvent.mouseLeave(otherShare);
  expect(screen.queryByRole("tooltip")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
  const priorSpend = screen.getByRole("img", { name: "Daily estimated spend" });
  fireEvent.mouseMove(priorSpend, { clientX: 110, clientY: 45 });
  expect(within(priorSpend.closest("figure")!).getByText("Nov 25 · before this billing cycle")).toBeTruthy();
  const firstCycleX = within(priorSpend).getByText("Nov 29").getAttribute("x");
  expect(priorSpend.querySelector(".usage-line")?.getAttribute("d")?.startsWith(`M ${firstCycleX},`)).toBe(true);
});
