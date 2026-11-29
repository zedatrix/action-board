// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Tabs from "../src/Tabs";
import type { Board, Decision, Todos } from "../src/data/types";
import { feedOf, feedPr } from "./feed-pr";

const { at, prLink, board } = vi.hoisted(() => {
  const at = "2026-11-10T09:00:00.000Z";
  const prLink = "https://github.com/acme/example-api/pull/801";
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
      waiting: [{ title: "Reconcile invoice totals", who: "Waiting on CI", link: prLink }],
      tickets: [{ id: "DEMO-44", title: "Calendar bug", status: "Ready for review" }],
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
      feedPr(801, { unresolved_count: 1, unresolved: [{ author: "reviewer", path: "index.ts", body: "Validate the cutoff", url: "" }] }),
      feedPr(802, { title: "Feed-only ledger cleanup" }),
    ])),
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
  expect(item?.closest("details:not([open])")).toBeNull();
  expect(item?.classList.contains("search-highlight")).toBe(true);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
  expect(screen.getByRole("tablist", { name: "Views" })).toBeTruthy();
}

it.each([
  ["open decision", "approve the schema", "panel-board", "decision:open"],
  ["answered decision", "enable the export", "panel-board", "decision:answered"],
  ["listed PR", "#801 cutoff", "panel-prs", `pr:other:waiting|${prLink}`],
  ["feed-only PR", "feed-only ledger", "panel-prs", `feed-pr:${feedPr(802).link}`],
  ["ticket", "calendar bug", "panel-prs", "ticket:tickets|DEMO-44"],
  ["project overview", "proj-100 website relaunch", "panel-project", "project-overview"],
  ["project milestone", "m3 progress 1", "panel-project", "milestone:PROJ-103"],
  ["project totals", "all milestones", "panel-project", "project-total"],
  ["to-do", "plan migration", "panel-board", "todo:parent"],
  ["subtask", "verify cutover", "panel-board", "todo:sub"],
  ["completed to-do", "rollout notes", "panel-board", "todo:done"],
])("clicks a search result for %s", async (_name, query, panel, id) => {
  renderTabs(panel === "panel-board" ? "#project" : "");
  fireEvent.click(findResult(query).option);
  await expectJump(panel, id);
});

it("jumps to a result with Enter", async () => {
  renderTabs();
  fireEvent.keyDown(findResult("calendar bug").input, { key: "Enter" });
  await expectJump("panel-prs", "ticket:tickets|DEMO-44");
});

it("follows a second click after the first result", async () => {
  renderTabs();
  fireEvent.click(findResult("calendar bug").option);
  await expectJump("panel-prs", "ticket:tickets|DEMO-44");

  fireEvent.click(findResult("enable the export").option);
  await expectJump("panel-board", "decision:answered");
  expect(document.querySelector('[data-search-id="ticket:tickets|DEMO-44"]')?.classList.contains("search-highlight")).toBe(false);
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
  expect(panel.querySelector('[data-search-id="ticket:tickets|DEMO-44"]')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "PRs" })));
});
