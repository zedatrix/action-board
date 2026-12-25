// @vitest-environment jsdom
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../src/data/types";
import { prsPanel, sectionHeadings, selectPrView, withPrs } from "./board-with-prs";

const link = (n: number) => `https://github.com/ROWSHR/rows-backend/pull/${n}`;

// The bundled board for the next import of App or Tabs; never the real board.ts.
const state = vi.hoisted(() => ({ board: undefined as unknown }));
vi.mock("../src/data/board", () => ({
  get board() {
    return state.board;
  },
}));
// PRs linked from the Payroll tab's testable list count as payroll; keep the real list out of these tests.
vi.mock("../src/data/payroll-testable", () => ({ payrollTestable: { updated_at: "2026-11-10T09:00:00.000Z", items: [] } }));

const glance: Board["glance"] = {
  waiting: [
    { title: "Fix login (#1)", who: "Vlad", link: link(1), base: " Main " },
    { title: "Payroll export (#2)", who: "QA", link: link(2), base: "payroll" },
    { title: "Docs (#3)", who: "Allen", link: link(3), base: "develop", hot: true },
    { title: "HotFix! tax rounding (#4)", who: "QA", link: link(4), base: "develop" },
    // Ethan's crm PR into main: Other repos, not Hotfixes.
    { title: "CRM change (#57)", who: "QA", link: "https://github.com/ROWSHR/crm/pull/57", base: "main" },
  ],
  others: [
    // On Ethan's account (fleet-built): filed by branches like his own.
    { title: "Banner (#5)", author: "zedatrix", who: "Allen's fixes", link: link(5), head: "hotfix/banner", hot: true },
    { title: "Tiers (#6)", author: "zedatrix", who: "Waiting on CI", link: link(6), base: "payroll" },
    // Someone else's: Review requests, whatever the branches.
    { title: "Slack (#7)", author: "Avi", who: "Two approvals", link: link(7) },
    { title: "Reports (#8)", author: "zedatrix", who: "Your review requested", link: link(8), base: "develop" },
    { title: "Home double shift later half flag (#1978)", author: "Zach", who: "Your review requested", link: link(1978), base: "main" },
  ],
  tickets: [{ id: "ROWS-1", title: "Ticket A", status: "In Review", link: "https://linear.app/rows/issue/ROWS-1" }],
};
const board = (g: Board["glance"]): Board => ({ updated_at: "2026-11-10T09:00:00.000Z", decisions: [], glance: g });

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.resetModules();
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in tests"))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function renderPrs(b: Board) {
  state.board = b;
  const { default: App } = await import("../src/App");
  const BoardAndPrs = withPrs(App);
  render(<BoardAndPrs />);
}

const section = (name: RegExp) => within(selectPrView(name)).getByRole("heading", { name }).closest("section")!;
const rows = (name: RegExp) => [...section(name).querySelectorAll<HTMLElement>("li.row")];
const titles = (name: RegExp) => rows(name).map((r) => r.querySelector(".title")?.textContent);
const origins = (name: RegExp) => rows(name).map((r) => r.querySelector(".origin")?.textContent);

describe("PRs tab", () => {
  it("mounts each PR view with its section and count", async () => {
    await renderPrs(board(glance));
    const panels = [...prsPanel().querySelectorAll<HTMLElement>("[data-section]")];
    expect(panels.map((s) => s.dataset.section)).toEqual(["tier3", "hotfix", "review_requests", "other", "tickets", "other_repos", "additional"]);
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 2", "Review requests 2", "Non-payroll PRs 3", "Tickets with no PR yet 1", "Other repos 1", "Additional GitHub PRs 0"]);
    // The PRs total counts every PR section (tickets are not PRs).
    expect(within(prsPanel()).getByRole("heading", { level: 2 }).textContent?.replace(/\s+/g, " ")).toBe("PRs 8");
  });

  it("files each PR by author, repo and branches, from both lists, with its origin label; a HotFix! title alone is not a hotfix", async () => {
    await renderPrs(board(glance));
    expect(titles(/^Hotfixes/)).toEqual(["Banner (#5)", "Fix login (#1)"]);
    expect(rows(/^Hotfixes/).map((row) => within(row).getByText("No Linear ticket").textContent)).toEqual(["No Linear ticket", "No Linear ticket"]);
    expect(prsPanel().textContent).not.toMatch(/Payroll export|Tiers \(#6\)/);
    // Hot first, then (no feed dates) waiting in file order, then others in file order.
    expect(titles(/^Non-payroll PRs/)).toEqual(["Docs (#3)", "HotFix! tax rounding (#4)", "Reports (#8)"]);
    expect(origins(/^Non-payroll PRs/)).toEqual(["Waiting on others", "Waiting on others", "Others' PRs with you"]);
    // #1978 is Zach's: a review request even with base main.
    expect(titles(/^Review requests/)).toEqual(["Slack (#7)", "Home double shift later half flag (#1978)"]);
    expect(origins(/^Review requests/)).toEqual(["Others' PRs with you", "Others' PRs with you"]);
    expect(titles(/^Other repos/)).toEqual(["CRM change (#57)"]);
  });

  it("labels Other repos rows with their repo, and no other row", async () => {
    await renderPrs(board(glance));
    const [crm] = rows(/^Other repos/);
    expect(crm.querySelector(".pr-line .repo-chip")?.textContent).toBe("crm");
    expect(crm.querySelector(".pr-line .title + .repo-chip")).toBeTruthy();
    expect(prsPanel().querySelectorAll(".repo-chip")).toHaveLength(1);
    // It still gets the flame like every PR row.
    expect(within(crm).getByRole("button", { name: /^(Mark|Remove) HOT$/ })).toBeTruthy();
  });

  it("shows a PR column with a link for every PR in every panel", async () => {
    await renderPrs(board(glance));
    const panels = [
      [/^Hotfixes/, [5, 1]],
      [/^Non-payroll PRs/, [3, 4, 8]],
      [/^Review requests/, [7, 1978]],
      [/^Other repos/, [57]],
    ] as const;
    for (const [name, numbers] of panels) {
      if (name.source !== "^Hotfixes") expect(within(section(name)).getByText("PR")).toBeTruthy();
      for (const [index, number] of numbers.entries()) {
        const crm = number === 57;
        const row = rows(name)[index];
        const prNumber = within(row).getByRole("link", { name: `${crm ? "crm" : "BE"} #${number}` });
        expect(prNumber.parentElement).toBe(row);
        expect(prNumber.getAttribute("href")).toBe(crm ? glance.waiting[4].link : link(number));
        expect(prNumber.getAttribute("target")).toBe("_blank");
      }
    }
    expect(within(section(/^Hotfixes/)).getAllByTitle("Target branch")).toHaveLength(2);
    expect(section(/^Tickets with no PR yet/).querySelector(".pr-number")).toBeNull();
  });

  it("leaves the PR column blank for a waiting row with a GitHub issue link", async () => {
    const issue = "https://github.com/ROWSHR/rows-backend/issues/99";
    await renderPrs(board({ ...glance, waiting: [{ title: "Triage #99", who: "QA", link: issue }], others: [] }));
    const [row] = rows(/^Non-payroll PRs/);
    const [titleLink] = within(row).getAllByRole("link");
    expect(within(row).getAllByRole("link")).toHaveLength(1);
    expect(titleLink.getAttribute("href")).toBe(issue);
    expect(row.querySelector(".pr-number")?.textContent).toBe("");
  });

  it("shows target branches from the board when available, along with author and waiting-on metadata", async () => {
    await renderPrs(board(glance));
    const [banner, login] = rows(/^Hotfixes/);
    expect(banner.querySelector(".meta")?.textContent).toBe("zedatrix · Allen's fixes");
    expect(login.querySelector(".meta")?.textContent).toBe("zedatrix · Vlad");
    expect(banner.querySelector(".target-branch")?.textContent).toBe("—");
    expect(login.querySelector(".target-branch")?.textContent).toBe("Main");
    for (const [r, number] of [[banner, 5], [login, 1]] as const) {
      const a = r.querySelector("a.item")!;
      expect(a.getAttribute("href")).toBe(link(number));
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("shows a visible HOT badge on hot PRs only, and sorts them first in their section", async () => {
    await renderPrs(board(glance));
    const badges = [...prsPanel().querySelectorAll(".hot-badge")];
    expect(badges.map((b) => b.textContent)).toEqual(["HOT", "HOT"]);
    expect(badges.map((b) => b.closest("li")!.querySelector(".title")!.textContent)).toEqual(["Banner (#5)", "Docs (#3)"]);
    expect(within(rows(/^Hotfixes/)[0]).getByText("HOT")).toBeTruthy();
    expect(rows(/^Hotfixes/)[0].classList.contains("hot")).toBe(true);
    expect(rows(/^Hotfixes/)[1].querySelector(".hot-badge")).toBeNull();
  });

  it("keeps the tickets panel as it was: id, title, status, link", async () => {
    await renderPrs(board(glance));
    const [t] = rows(/^Tickets with no PR yet/);
    expect(t.querySelector(".tid")?.textContent).toBe("ROWS-1");
    expect(t.querySelector(".title")?.textContent).toBe("ROWS-1Ticket A");
    expect(t.querySelector(".status")?.className).toBe("status review");
    expect(t.querySelector("a.item")?.getAttribute("href")).toBe("https://linear.app/rows/issue/ROWS-1");
  });

  it("shows Nothing here. in every empty section, and loads a board without others", async () => {
    await renderPrs(board({ waiting: [], tickets: [] }));
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 0", "Non-payroll PRs 0", "Tickets with no PR yet 0", "Other repos 0", "Additional GitHub PRs 0"]);
    for (const name of [/^Tier 3 Reviews/, /^Hotfixes/, /^Review requests/, /^Non-payroll PRs/, /^Tickets with no PR yet/, /^Other repos/, /^Additional GitHub PRs/]) {
      expect(within(section(name)).getByText("Nothing here.")).toBeTruthy();
    }
    expect(prsPanel().querySelectorAll("li")).toHaveLength(0);
  });

  it("leaves nothing PR or ticket related on the Board tab", async () => {
    state.board = board(glance);
    const { default: Tabs } = await import("../src/Tabs");
    render(<Tabs />);
    const boardPanel = document.getElementById("panel-board")!;
    expect(boardPanel.querySelectorAll("a.item, .hot-badge, .panel")).toHaveLength(0);
    for (const text of ["Hotfixes", "Review requests", "Other repos", "Waiting on others", "Others' PRs with you", "Tickets with no PR yet", "Fix login", "Ticket A"]) {
      expect(boardPanel.textContent).not.toContain(text);
    }
    // Non-project PRs and the ticket are in the PRs tab.
    const prs = document.getElementById("panel-prs")!;
    expect(prs.querySelectorAll("li.row")).toHaveLength(9);
    expect(prs.textContent).toContain("Ticket A");
    expect(document.querySelectorAll("#panel-payroll [data-project-pr]")).toHaveLength(2);
  });
});
