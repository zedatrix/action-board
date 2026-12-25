// @vitest-environment jsdom
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isBoard, parseBoardSource } from "../src/data/parse";
import type { Board, OtherPR } from "../src/data/types";
import { sortOthers } from "../src/others";
import { sectionHeadings, selectPrView, withPrs } from "./board-with-prs";

const pr = (title: string, who: string, author = "Allen"): OtherPR => ({ title, author, who, link: `https://github.com/o/r/pull/${title.length}${title.charCodeAt(0)}` });

// The bundled board for the next import of App; never the real board.ts.
const state = vi.hoisted(() => ({ board: undefined as unknown }));
vi.mock("../src/data/board", () => ({
  get board() {
    return state.board;
  },
}));

const base = (glance: Board["glance"]): Board => ({ updated_at: "2026-11-10T09:00:00.000Z", decisions: [], glance });

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in tests"))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function renderApp(board: unknown) {
  state.board = board;
  const { default: App } = await import("../src/App");
  const BoardAndPrs = withPrs(App);
  render(<BoardAndPrs />);
}

const nonPayroll = () => within(selectPrView(/^Non-payroll PRs/)).getByRole("heading", { name: /^Non-payroll PRs/ }).closest("section")!;
const othersRows = () => [...nonPayroll().querySelectorAll<HTMLElement>("li.row")].filter((row) => row.querySelector(".origin")?.textContent === "Others' PRs with you");

describe("sortOthers", () => {
  it("puts review requested first, case-insensitive, and keeps the order within each group", () => {
    const a = pr("A", "Allen's fixes");
    const b = pr("B", "Your review requested");
    const c = pr("C", "CI failing");
    const d = pr("D", "REVIEW REQUESTED from you");
    const e = pr("E", "Re-review requested");
    expect(sortOthers([a, b, c, d, e])).toEqual([b, d, e, a, c]);
  });

  it("leaves a list with no review requests as it is, and does not change its input", () => {
    const list = [pr("A", "Allen's fixes"), pr("B", "Waiting on QA")];
    const copy = [...list];
    expect(sortOthers(list)).toEqual(copy);
    expect(sortOthers([])).toEqual([]);
    sortOthers([list[1], pr("C", "review requested")]);
    expect(list).toEqual(copy);
  });
});

describe("isBoard and others", () => {
  it("accepts a board without others and with an others array", () => {
    expect(isBoard(base({ waiting: [], tickets: [] }))).toBe(true);
    expect(isBoard(base({ waiting: [], tickets: [], others: [pr("A", "x")] }))).toBe(true);
  });

  it("rejects others that is not an array", () => {
    for (const others of [{}, "x", 3, null]) expect(isBoard({ ...base({ waiting: [], tickets: [] }), glance: { waiting: [], tickets: [], others } })).toBe(false);
  });

  it("parses a board.ts source without others", () => {
    const src = `/* BOARD-JSON-START */\n${JSON.stringify(base({ waiting: [], tickets: [] }))}\n/* BOARD-JSON-END */`;
    expect(parseBoardSource(src).glance.others).toBeUndefined();
  });
});

// Others' PRs used to have their own Board panel; they now sit on the PRs tab. One someone else authored goes under
// Review requests; one on Ethan's account (zedatrix) goes to the section its branches pick (no base or head:
// Non-payroll PRs). Each is labeled with where it came from.
describe("Others' PRs with you on the PRs tab", () => {
  const others = [pr("Billing banner", "Allen's fixes", "Cally"), pr("Tax tiers", "Your review requested", "Allen"), pr("Slack alerts", "review requested", "Avi"), pr("Fleet fix", "Allen's fixes", "zedatrix")];
  const glance: Board["glance"] = {
    waiting: [{ title: "My PR", who: "Vlad", link: "https://github.com/o/r/pull/9" }],
    tickets: [{ id: "ROWS-1", title: "A ticket", status: "To Do" }],
    others,
  };
  const reviewRequests = () => within(selectPrView(/^Review requests/)).getByRole("heading", { name: /^Review requests/ }).closest("section")!;
  const requestRows = () => [...reviewRequests().querySelectorAll<HTMLElement>("li.row")];

  it("files others' PRs under Review requests and Ethan's with the waiting PRs, with counts, and none on the Board", async () => {
    await renderApp(base(glance));
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 3", "Non-payroll PRs 2", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 0"]);
    expect(othersRows().map((r) => r.querySelector(".title")?.textContent)).toEqual(["Fleet fix"]);
    expect(document.querySelector(".page")!.querySelectorAll("a.item")).toHaveLength(0);
  });

  it("lists review requests in file order (no feed dates), each row a new-tab link with title, author and who, labeled Others' PRs with you", async () => {
    await renderApp(base(glance));
    const rows = requestRows();
    expect(rows.map((r) => r.querySelector(".origin")?.textContent)).toEqual(["Others' PRs with you", "Others' PRs with you", "Others' PRs with you"]);
    expect(rows.map((r) => r.querySelector(".title")?.textContent)).toEqual(["Billing banner", "Tax tiers", "Slack alerts"]);
    expect(rows.map((r) => r.querySelector(".meta")?.textContent)).toEqual(["Cally · Allen's fixes", "Allen · Your review requested", "Avi · review requested"]);
    for (const [i, r] of rows.entries()) {
      const a = r.querySelector("a.item")!;
      expect(a.getAttribute("href")).toBe(others[i].link);
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("counts none and lists none when the file has no others", async () => {
    const { others: _, ...old } = glance;
    await renderApp(base(old));
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 0", "Non-payroll PRs 1", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 0"]);
    expect(othersRows()).toHaveLength(0);
    expect(nonPayroll().querySelector(".origin")?.textContent).toBe("Waiting on others");
  });

  it("shows count 0 and Nothing here. in every PR section when there are no PRs", async () => {
    await renderApp(base({ waiting: [], tickets: glance.tickets }));
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 0", "Non-payroll PRs 0", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 0"]);
    for (const name of [/^Hotfixes/, /^Non-payroll PRs/, /^Review requests/, /^Other repos/]) {
      const section = within(selectPrView(name)).getByRole("heading", { name }).closest("section")!;
      expect(within(section).getByText("Nothing here.")).toBeTruthy();
      expect(section.querySelectorAll("li")).toHaveLength(0);
    }
  });
});
