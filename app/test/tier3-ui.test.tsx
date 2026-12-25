// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PrFeed } from "../src/feedTypes";
import { linkKey } from "../src/prFeed";
import { feedOf, tier3Pr } from "./feed-pr";

vi.mock("../src/data/board", () => ({
  board: { updated_at: "2026-12-02T13:00:00Z", decisions: [], glance: { waiting: [], tickets: [] } },
}));

const ticket = { id: "ROWS-6013", url: "https://linear.app/rows/issue/ROWS-6013" };
const approved = tier3Pr(2153, {
  title: "Reconcile rounding", cally: "approved", ci: "passing", requested: true, ticket,
  otherHumanApprovalsAtHead: 2, otherHumanApproversAtHead: ["Alba", "Wren"],
});
const stale = tier3Pr(2154, {
  cally: "stale", updated_at: "2026-12-02T15:00:00Z",
  otherHumanApprovalsAtHead: 3, otherHumanApproversAtHead: ["Alba", "Wren", "Jules"],
});
const changes = tier3Pr(2155, {
  cally: "changes_requested", ci: "failing", otherHumanApprovalsAtHead: 1, otherHumanApproversAtHead: ["Jules"],
});
const older = tier3Pr(2156, { cally: "approved", ci: "pending", updated_at: "2026-12-01T15:00:00Z" });
const hidden = tier3Pr(2157, { title: "Already reviewed", ethan: "approved" });
const feed = feedOf([], { tier3_reviews: [stale, changes, older, approved, hidden] });

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("EventSource", undefined);
  localStorage.clear();
  history.replaceState(null, "", "/#prs");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderTabs(data: PrFeed) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/__ab/feed") return Response.json(data);
    return new Response(null, { status: 204 });
  }));
  const { default: Tabs } = await import("../src/Tabs");
  await act(async () => { render(<Tabs />); });
}

it("renders ready PRs above waiting PRs and keeps already approved PRs hidden", async () => {
  await renderTabs(feed);
  expect(screen.getByRole("heading", { name: "Tier 3 Reviews 4" })).toBeTruthy();
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.getAttribute("aria-label") ?? cell.textContent))
    .toEqual(["Pull request", "Author", "Cally QA", "Human approvals", "Your approval", "CI", "Six"]);
  const rows = [...table.querySelectorAll<HTMLTableRowElement>("[data-tier3-pr]")];
  expect(rows.map((row) => row.dataset.tier3Pr)).toEqual([approved, older, changes, stale].map((pr) => linkKey(pr.link)));
  expect(rows.map((row) => [1, 2, 4, 5].map((index) => row.cells[index].textContent))).toEqual([
    ["ari", "Approved at head", "Needed", "CI passing"],
    ["ari", "Approved at head", "Needed", "CI pending"],
    ["ari", "Changes requested", "Needed", "CI failing"],
    ["ari", "Stale (older head)", "Needed", "none"],
  ]);
  expect(within(rows[3]).getByText("Stale (older head)").classList.contains("ci-pending")).toBe(true);
  const badges = [
    { label: "Ready for you (2/2)", names: "Alba, Wren", ready: true },
    { label: "Waiting (0/2)", names: null, ready: false },
    { label: "Waiting (1/2)", names: "Jules", ready: false },
    { label: "Waiting on Cally (3/2)", names: "Alba, Wren, Jules", ready: false },
  ];
  for (const [index, { label, names, ready }] of badges.entries()) {
    const row = rows[index];
    const cell = row.cells[3];
    const badge = within(cell).getByText(label);
    expect(row.classList.contains("tier3-ready")).toBe(ready);
    expect(badge.classList.contains(ready ? "ci-passing" : "ci-pending")).toBe(true);
    expect(badge.getAttribute("title")).toBe(names);
    expect(cell.querySelector(".tier3-approvers")?.textContent ?? null).toBe(names);
  }
  const first = within(rows[0]);
  const title = first.getByRole("link", { name: approved.title });
  expect(title.getAttribute("href")).toBe(approved.link);
  expect(title.getAttribute("target")).toBe("_blank");
  expect(title.getAttribute("rel")).toBe("noopener noreferrer");
  expect(first.getByRole("link", { name: ticket.id }).getAttribute("href")).toBe(ticket.url);
  expect(first.getByText("rows-backend #2153")).toBeTruthy();
  expect(first.getByText("requested")).toBeTruthy();
  expect(first.getByText("Approved at head").classList.contains("ci-passing")).toBe(true);
  expect(screen.queryByText(hidden.title)).toBeNull();
  expect(screen.getByText("1 already approved by you at the current head are hidden")).toBeTruthy();
});

it("indexes the human approvals label and each approver for search", async () => {
  const { tier3Entry } = await import("../src/Tier3Table");
  expect(tier3Entry(approved).fields).toEqual(expect.arrayContaining(["Ready for you (2/2)", "Alba", "Wren"]));
});

it.each([
  { extra: {}, missing: true, error: false },
  { extra: { tier3_reviews: [] }, missing: false, error: false },
  { extra: { tier3_reviews: [], tier3_error: "search unavailable" }, missing: false, error: true },
])("shows the appropriate empty state for $extra", async ({ extra, missing, error }) => {
  await renderTabs(feedOf([], extra));
  expect(screen.getByRole("heading", { name: "Tier 3 Reviews 0" })).toBeTruthy();
  expect(within(screen.getByRole("tabpanel")).getAllByRole("heading", { level: 3 })).toHaveLength(1);
  expect(screen.getByText("Nothing here.", { selector: '[data-section="tier3"] p' })).toBeTruthy();
  expect(Boolean(screen.queryByText("Tier 3 data not loaded yet"))).toBe(missing);
  expect(Boolean(screen.queryByText("Tier 3 feed error: search unavailable"))).toBe(error);
});

it("keeps rows visible when a later Tier 3 fetch fails", async () => {
  await renderTabs({ ...feed, tier3_error: "search unavailable" });
  expect(screen.getByRole("status").textContent).toBe("Tier 3 feed error: search unavailable");
  expect(screen.getByRole("link", { name: approved.title })).toBeTruthy();
});

it("filters rows by one or more authors, keeps the order and remembers the pick", async () => {
  const bo = tier3Pr(2160, { author: "bo", cally: "approved", ci: "passing", otherHumanApprovalsAtHead: 2 });
  const cy = tier3Pr(2161, { author: "cy" });
  await renderTabs(feedOf([], { tier3_reviews: [stale, approved, bo, cy] }));
  const group = screen.getByRole("group", { name: "Filter by author" });
  expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "ari", "bo", "cy"]);
  const keys = () => [...screen.getByRole("table").querySelectorAll<HTMLElement>("[data-tier3-pr]")].map((r) => r.dataset.tier3Pr);
  fireEvent.click(within(group).getByRole("button", { name: "ari" }));
  expect(screen.getByRole("heading", { name: "Tier 3 Reviews 2 of 4" })).toBeTruthy();
  expect(keys()).toEqual([approved, stale].map((pr) => linkKey(pr.link)));
  fireEvent.click(within(group).getByRole("button", { name: "bo" }));
  expect(keys()).toEqual([approved, bo, stale].map((pr) => linkKey(pr.link)));
  expect(screen.getByRole("table").querySelector(`[data-tier3-pr="${linkKey(bo.link)}"]`)?.classList.contains("tier3-ready")).toBe(true);
  expect(JSON.parse(localStorage.getItem("ab.tier3.authors")!)).toEqual(["ari", "bo"]);
  fireEvent.click(within(group).getByRole("button", { name: "All" }));
  expect(screen.getByRole("heading", { name: "Tier 3 Reviews 4" })).toBeTruthy();
  expect(within(group).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
});
