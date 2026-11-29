import { describe, expect, it } from "vitest";
import type { Decision } from "../src/data/types";
import { feedPr } from "./feed-pr";
import {
  additionalPrEntry,
  buildIndex,
  decisionEntry,
  isSearchHotkey,
  milestoneEntry,
  projectTotalEntry,
  prEntry,
  search,
  ticketEntry,
  todoEntry,
} from "../src/search";

const at = "2026-11-27T19:11:26Z";
const decision: Decision = {
  id: "threshold", title: "Review hold", question: "What should we do?",
  context: "The threshold\n was exceeded",
  details: ["One-off adjustment", { label: "Tradeoffs", items: ["Estimated risk"] }],
  what_happens_after: "Notify the team", options: [{ id: "wait", label: "Wait for the review" }],
  card_ref: "DEMO-100", link: "https://example.org/evidence", created_at: at,
};
const feed = feedPr(801, {
  title: "Schedule display", author: "example-reviewer", ci: "passing",
  labels: [{ name: "frontend", color: "" }],
  unresolved: [{ body: "Check leap years", path: "schedule.ts", author: "", url: "" }],
});
const onlyInFeed = feedPr(802, { title: "Additional fix", author: "example-reviewer" });
const counts = { done: 1, in_progress: 2, left: 3, total: 4 };
const index = buildIndex([
  decisionEntry(decision),
  decisionEntry({
    ...decision, id: "answered", title: "Previous review",
    answer: { answer: ["wait"], answer_label: ["Deferred until Tuesday"], answered_by: "chat", answered_at: at },
  }),
  prEntry("period", "Project PRs", {
    origin: "others", item: { author: "Example reviewer", title: "Schedule display", who: "Your review requested", link: feed.link }, feed,
  }, ["HOT", "Others' PRs with you"]),
  prEntry("no-feed", "Non-project PRs", {
    origin: "waiting", item: { title: "Glance only", who: "Waiting on testing", link: "https://github.com/example-org/another-repo/pull/903" },
  }, []),
  additionalPrEntry("additional", onlyInFeed),
  ticketEntry("bug", { id: "DEMO-44", title: "Calendar bug", status: "Ready for review" }),
  milestoneEntry({ key: "M3", id: "DEMO-55", title: "Funding", url: "https://example.org/funding", ...counts }),
  projectTotalEntry(counts),
  todoEntry({ id: "todo", name: "Call the vendor", priority: "high", description: "Discuss bank transfer", comments: [{ id: "c", author: "Example colleague", text: "Have the account number ready", at }], done_at: at, created_at: at, updated_at: at }),
]);

describe("board search", () => {
  it.each([
    ["threshold EXCEEDED wait", "decision:threshold"],
    ["tradeoffs estimated adjustment demo-100 example.org/evidence", "decision:threshold"],
    ["deferred Tuesday", "decision:answered"],
    ["#801 example-reviewer example-api ci passing hot frontend leap", "pr:period"],
    ["another-repo #903 testing", "pr:no-feed"],
    ["additional #802 example-reviewer", "feed-pr:additional"],
    ["demo-44 ready review", "ticket:bug"],
    ["m3 funding demo-55 progress 2", "milestone:DEMO-55"],
    ["all milestones done 1", "project-total"],
    ["bank transfer colleague account", "todo:todo"],
  ])("matches %s across fields", (query, id) => {
    expect(search(index, query).map((match) => match.id)).toContain(id);
  });

  it("normalizes whitespace and matches case-insensitive substrings", () => {
    expect(search(index, "  ThReSh\t\n  EXCEED ").find((match) => match.id === "decision:threshold")?.snippet)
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
