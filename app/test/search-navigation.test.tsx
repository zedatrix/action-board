// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Tabs from "../src/Tabs";
import type { Board, Decision, Documents, DocumentsTestable, Payroll, PayrollTestable, Todos } from "../src/data/types";
import { feedOf, feedPr, tier3Pr } from "./feed-pr";

const { at, prLink, board } = vi.hoisted(() => {
  const at = "2026-11-10T09:00:00.000Z";
  const prLink = "https://github.com/ROWSHR/rows-backend/pull/712";
  const decision = {
    id: "open",
    card_ref: null,
    question: "Approve the schema?",
    what_happens_after: "Tell the team.",
    options: [{ id: "yes", label: "Yes" }],
    created_at: at,
  } satisfies Decision;
  const board = {
    updated_at: at,
    decisions: [
      decision,
      {
        ...decision,
        id: "answered",
        question: "Enable the export?",
        answer: { answer: "yes", answer_label: "Yes", answered_by: "chat", answered_at: at },
      },
    ],
    glance: {
      waiting: [
        { title: "Reconcile invoice totals", who: "Waiting on CI", link: prLink },
        { title: "Review tax deductions", who: "Waiting on CI", link: prLink.replace("712", "715") },
      ],
      tickets: [{ id: "ROWS-44", title: "Calendar bug", status: "Ready for review" }],
    },
  } satisfies Board;
  return { at, prLink, board };
});

vi.mock("../src/data/board", () => ({ board }));

vi.mock("../src/data/todos", () => {
  const defaults = { priority: "medium" as const, comments: [], created_at: at, updated_at: at };
  return {
    todos: {
      updated_at: at,
      items: [
        { ...defaults, id: "parent", name: "Plan migration" },
        { ...defaults, id: "sub", name: "Verify cutover", parent_id: "parent" },
        { ...defaults, id: "done", name: "Write rollout notes", done_at: at },
      ],
    } satisfies Todos,
  };
});

vi.mock("../src/data/payroll", () => ({
  payroll: {
    updated_at: at,
    parent: { id: "ROWS-50", url: "https://linear.app/example/issue/ROWS-50" },
    milestones: [{
      key: "M3", id: "ROWS-55", title: "Funding", url: "https://linear.app/example/issue/ROWS-55",
      done: 1, in_progress: 2, left: 3, total: 4,
    }],
  } satisfies Payroll,
}));

vi.mock("../src/data/payroll-testable", () => ({
  payrollTestable: {
    updated_at: at,
    items: [{
      title: "Try onboarding", where: "/start", how_to_test: "Create a workspace",
      milestone: "ROWS-55", ticket: "ROWS-56", pr_url: prLink.replace("712", "715"), added_at: at,
    }],
  } satisfies PayrollTestable,
}));

vi.mock("../src/data/documents", () => ({
  documents: {
    updated_at: at,
    parent: { id: "ROWS-5349", title: "Library Feature", url: "https://linear.app/rows/issue/ROWS-5349" },
    counts: { done: 0, in_progress: 1, left: 1, total: 1 },
    tickets: [{
      id: "ROWS-5350", title: "Grant library upload permissions", url: "https://linear.app/rows/issue/ROWS-5350",
      status: "In Progress", status_type: "started", label: "Backend",
    }],
  } satisfies Documents,
}));

vi.mock("../src/data/documents-testable", () => ({
  documentsTestable: {
    updated_at: at,
    items: [{
      title: "Try PDF preview", where: "https://example.rowstest.com/library", how_to_test: "Open a PDF",
      milestone: "ROWS-5349", ticket: "ROWS-5350", pr_url: prLink, added_at: at,
    }],
  } satisfies DocumentsTestable,
}));

class SearchEventSource extends EventTarget {
  static current: SearchEventSource;
  constructor() {
    super();
    SearchEventSource.current = this;
  }
  close() {}
}

const scroll = vi.fn();
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("EventSource", SearchEventSource);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  scroll.mockReset();
  // jsdom has no scrollIntoView. Recent Chromium returns a Promise here.
  scroll.mockImplementation(() => Promise.resolve());
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
});

afterEach(() => {
  try {
    cleanup();
    expect(vi.mocked(console.error).mock.calls).toEqual([]);
  } finally {
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

function renderTabs(start = "") {
  window.history.replaceState(null, "", "/" + start);
  render(<StrictMode><Tabs /></StrictMode>);
  act(() => SearchEventSource.current.dispatchEvent(new MessageEvent("feed", {
    data: JSON.stringify(feedOf([
      feedPr(712, { unresolved: [{ author: "reviewer", path: "index.ts", body: "Validate the cutoff", url: "" }] }),
      feedPr(713, { title: "Feed-only ledger cleanup" }),
      feedPr(714, { title: "Standalone hotfix", pinned_hotfix: true }),
      feedPr(715, { base: "payroll" }),
      feedPr(717, { title: "Broaden library preview", head: "feature/rows-5350" }),
    ], { tier3_reviews: [tier3Pr(716, { title: "Ledger approval", cally: "approved" })], hotfix_tickets: [{
      id: "ROWS-71", url: "https://linear.app/rows/issue/ROWS-71", title: "Repair login", status: "In Progress", completed: false, prs: [],
    }] })),
  })));
}

function findResult(query: string) {
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  const input = screen.getByRole("combobox", { name: "Search the board" });
  fireEvent.change(input, { target: { value: query } });
  return { input, option: screen.getByRole("option") };
}

async function expectJump(panelId: string, searchId: string) {
  const panel = screen.getByRole("tabpanel");
  expect(panel.id).toBe(panelId);
  expect(panel.hidden).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  const item = panel.querySelector<HTMLElement>(`[data-search-id="${searchId}"]`);
  expect(item).not.toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(item));
  expect(item?.closest("details:not([open]), [hidden]")).toBeNull();
  expect(item?.classList.contains("search-highlight")).toBe(true);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
  expect(screen.getByRole("tablist", { name: "Views" })).toBeTruthy();
}

it.each([
  ["open decision", "approve the schema", "panel-board", "decision:open"],
  ["answered decision", "enable the export", "panel-board", "decision:answered"],
  ["listed PR", "#712 cutoff", "panel-prs", `pr:other:waiting|${prLink}`],
  ["feed-only PR", "feed-only ledger", "panel-prs", "feed-pr:https://github.com/rowshr/rows-backend/pull/713"],
  ["ticket", "calendar bug", "panel-prs", "ticket:tickets|ROWS-44"],
  ["hotfix ticket", "rows-71 login", "panel-prs", "hotfix-ticket:ROWS-71"],
  ["hotfix orphan", "standalone hotfix", "panel-prs", "pr:hotfix:hotfix|https://github.com/ROWSHR/rows-backend/pull/714"],
  ["payroll milestone", "m3 progress 2", "panel-payroll", "milestone:ROWS-55"],
  ["payroll testable item", "try onboarding", "panel-payroll", "testable:ROWS-56"],
  ["documents PR", "broaden library preview", "panel-documents", "project-pr:https://github.com/rowshr/rows-backend/pull/717"],
  ["documents epic", "library feature progress 1", "panel-documents", "documents-project"],
  ["documents ticket", "rows-5350 upload backend", "panel-documents", "ticket:ROWS-5350"],
  ["documents testable item", "open a pdf", "panel-documents", "testable:ROWS-5350"],
  ["CRM epic", "crm project sym-108", "panel-crm", "crm-project"],
  ["to-do", "plan migration", "panel-board", "todo:parent"],
  ["subtask", "verify cutover", "panel-board", "todo:sub"],
  ["completed to-do", "rollout notes", "panel-board", "todo:done"],
])("clicks a search result for %s", async (_name, query, panel, id) => {
  renderTabs(panel === "panel-board" ? "#payroll" : "");
  const { option } = findResult(query);
  if (panel === "panel-documents") expect(option.textContent).toContain("Documents Project · ");
  if (panel === "panel-crm") expect(option.textContent).toContain("CRM Project · Epic");
  fireEvent.click(option);
  await expectJump(panel, id);
  if (panel === "panel-documents") expect(window.location.hash).toBe("#documents");
  if (panel === "panel-crm") expect(window.location.hash).toBe("#crm");
});

it("switches between Tier 3 and the Payroll project and reveals their search results", async () => {
  renderTabs("#prs/hotfixes");
  fireEvent.click(findResult("#716 approved at head").option);
  await expectJump("panel-prs", "tier3-pr:https://github.com/rowshr/rows-backend/pull/716");
  expect(window.location.hash).toBe("#prs/tier3");

  const payrollResult = findResult("review tax deductions").option;
  expect(payrollResult.textContent).toContain("Payroll project · Pull requests");
  fireEvent.click(payrollResult);
  await expectJump("panel-payroll", `project-pr:${prLink.toLowerCase().replace("712", "715")}`);
  expect(window.location.hash).toBe("#payroll");
});

it("shows the two labeled PR groups and their live counts, and remembers the selected view", () => {
  renderTabs("#prs");
  const nav = within(screen.getByRole("navigation", { name: "PR views" }));
  const labels = (group: string) => within(nav.getByRole("group", { name: group }))
    .getAllByRole("button").map((button) => button.textContent?.replace(/\s+/g, " "));
  expect(labels("Needs your action")).toEqual(["Tier 3 Reviews 1", "Hotfixes 2", "Review requests 0"]);
  expect(labels("Lookup / reference")).toEqual([
    "Non-payroll PRs 1", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 1",
  ]);
  expect(nav.getByRole("button", { name: "Tier 3 Reviews 1", current: "page" })).toBeTruthy();

  const hotfixes = nav.getByRole("button", { name: "Hotfixes 2" });
  fireEvent.click(hotfixes);
  expect(window.location.hash).toBe("#prs/hotfixes");
  expect(hotfixes.getAttribute("aria-current")).toBe("page");
  const shown = within(screen.getByRole("tabpanel")).getAllByRole("heading", { level: 3 });
  expect(shown.map((heading) => heading.textContent)).toEqual(["Hotfixes 2"]);
  expect(document.querySelector("#pr-view-tier3[hidden] [data-tier3-pr]")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab", { name: "Board" }));
  fireEvent.click(screen.getByRole("tab", { name: "PRs" }));
  expect(window.location.hash).toBe("#prs/hotfixes");
  expect(hotfixes.getAttribute("aria-current")).toBe("page");

  window.history.replaceState(null, "", "#prs/bad-suffix");
  fireEvent(window, new HashChangeEvent("hashchange"));
  expect(nav.getByRole("button", { name: "Tier 3 Reviews 1", current: "page" })).toBeTruthy();
});

it("jumps to a result with Enter", async () => {
  renderTabs();
  fireEvent.keyDown(findResult("calendar bug").input, { key: "Enter" });
  await expectJump("panel-prs", "ticket:tickets|ROWS-44");
});

it("follows a second click after the first result", async () => {
  renderTabs();
  fireEvent.click(findResult("calendar bug").option);
  await expectJump("panel-prs", "ticket:tickets|ROWS-44");

  fireEvent.click(findResult("enable the export").option);
  await expectJump("panel-board", "decision:answered");
  expect(document.querySelector('[data-search-id="ticket:tickets|ROWS-44"]')?.classList.contains("search-highlight")).toBe(false);
});

it("keeps rendering and focuses the destination tab if a live update removes the selected row", async () => {
  renderTabs();
  const { option } = findResult("calendar bug");
  act(() => {
    fireEvent.click(option);
    SearchEventSource.current.dispatchEvent(new MessageEvent("board", {
      data: JSON.stringify({ ...board, glance: { ...board.glance, tickets: [] } }),
    }));
  });
  const panel = screen.getByRole("tabpanel");
  expect(panel.id).toBe("panel-prs");
  expect(panel.querySelector('[data-search-id="ticket:tickets|ROWS-44"]')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "PRs" })));
});
