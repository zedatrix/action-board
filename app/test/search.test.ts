import { describe, expect, it } from "vitest";
import type { Decision } from "../src/data/types";
import { normalizeItem } from "../src/prFeed";
import {
  additionalPrEntry,
  buildIndex,
  decisionEntry,
  isSearchHotkey,
  milestoneEntry,
  payrollTotalEntry,
  prEntry,
  search,
  testableEntry,
  ticketEntry,
  todoEntry,
} from "../src/search";

const at = "2026-11-27T19:11:26Z";
const decision: Decision = {
  id: "breach", title: "Review hold", question: "What should we do?",
  context: "The threshold\n was exceeded",
  details: ["One-off adjustment", { label: "Tradeoffs", items: ["Estimated risk"] }],
  what_happens_after: "Notify the team", options: [{ id: "wait", label: "Wait for Cally" }],
  card_ref: "ROWS-100", link: "https://example.org/evidence", created_at: at,
};
const link = "https://github.com/ROWSHR/rows-backend/pull/2070";
const feed = normalizeItem({
  link, title: "Pay period display", repo: "rows-backend", number: 2070, author: "allenmabraham",
  ci: "passing", labels: [{ name: "frontend" }], unresolved: [{ body: "Check leap years", path: "pay-period.ts" }],
})!;
const onlyInFeed = { ...feed, link: link.replace("2070", "2071"), number: 2071, title: "Additional fix" };
const counts = { done: 1, in_progress: 2, left: 3, total: 4 };
const index = buildIndex([
  decisionEntry(decision),
  decisionEntry({
    ...decision, id: "answered", title: "Previous review",
    answer: { answer: ["wait"], answer_label: ["Deferred until Tuesday"], answered_by: "chat", answered_at: at },
  }),
  prEntry("period", "Review requests", {
    origin: "others", item: { author: "Allen", title: "Pay period display", who: "Your review requested", link }, feed,
  }, ["HOT", "Others' PRs with you"]),
  prEntry("no-feed", "Non-payroll PRs", {
    origin: "waiting", item: { title: "Glance only", who: "Waiting on testing", link: "https://github.com/org/another-repo/pull/42" },
  }, []),
  additionalPrEntry("additional", onlyInFeed),
  ticketEntry("bug", { id: "ROWS-44", title: "Calendar bug", status: "Ready for review" }),
  milestoneEntry({ key: "M3", id: "ROWS-55", title: "Funding", url: "https://example.org/funding", ...counts }),
  payrollTotalEntry(counts),
  testableEntry({ title: "Try onboarding", where: "/start", how_to_test: "Create a workspace", milestone: "ROWS-55", ticket: "ROWS-56", pr_url: link, added_at: at }),
  todoEntry({ id: "todo", name: "Call payroll", priority: "high", description: "Discuss bank transfer", comments: [{ id: "c", author: "Cally", text: "Have the account number ready", at }], done_at: at, created_at: at, updated_at: at }),
]);

describe("board search", () => {
  it.each([
    ["threshold EXCEEDED wait", "decision:breach"],
    ["tradeoffs estimated adjustment rows-100 example.org/evidence", "decision:breach"],
    ["deferred Tuesday", "decision:answered"],
    ["#2070 allenmabraham rows-backend ci passing hot frontend leap", "pr:period"],
    ["another-repo #42 testing", "pr:no-feed"],
    ["additional #2071 allenmabraham", "feed-pr:additional"],
    ["rows-44 ready review", "ticket:bug"],
    ["m3 funding rows-55 progress 2", "milestone:ROWS-55"],
    ["all milestones done 1", "payroll-total"],
    ["/start workspace rows-56", "testable:ROWS-56"],
    ["bank transfer cally account", "todo:todo"],
  ])("matches %s across fields", (query, id) => {
    expect(search(index, query).map((match) => match.id)).toContain(id);
  });

  it("normalizes whitespace and matches case-insensitive substrings", () => {
    expect(search(index, "  ThReSh\t\n  EXCEED ").find((match) => match.id === "decision:breach")?.snippet)
      .toBe("The threshold was exceeded");
  });

  it("returns the answered card's location and answer snippet", () => {
    expect(search(index, "tuesday")).toEqual([{
      id: "decision:answered", tab: "board", section: "Decision history", title: "Previous review", snippet: "Deferred until Tuesday",
    }]);
  });

  it("requires every word to match and returns nothing for a blank query", () => {
    expect(search(index, "calendar missing")).toEqual([]);
    expect(search(index, "calendar transfer")).toEqual([]);
    expect(search(index, "")).toEqual([]);
    expect(search(index, "  \t\n ")).toEqual([]);
  });
});

describe("isSearchHotkey", () => {
  const key = { key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  it("accepts Cmd-K on Mac and Ctrl-K on other platforms", () => {
    expect(isSearchHotkey({ ...key, metaKey: true }, true)).toBe(true);
    expect(isSearchHotkey({ ...key, key: "K", ctrlKey: true }, false)).toBe(true);
    expect(isSearchHotkey({ ...key, ctrlKey: true }, true)).toBe(false);
    expect(isSearchHotkey({ ...key, metaKey: true }, false)).toBe(false);
  });

  it("ignores Cmd-F on Mac and Ctrl-F on other platforms", () => {
    expect(isSearchHotkey({ ...key, key: "f", metaKey: true }, true)).toBe(false);
    expect(isSearchHotkey({ ...key, key: "f", ctrlKey: true }, false)).toBe(false);
  });

  it("ignores unrelated keys and modifiers", () => {
    expect(isSearchHotkey(key, true)).toBe(false);
    expect(isSearchHotkey({ ...key, key: "g", metaKey: true }, true)).toBe(false);
    expect(isSearchHotkey({ ...key, ctrlKey: true, shiftKey: true }, false)).toBe(false);
    expect(isSearchHotkey({ ...key, ctrlKey: true, altKey: true }, false)).toBe(false);
    expect(isSearchHotkey({ ...key, ctrlKey: true, metaKey: true }, true)).toBe(false);
  });
});
