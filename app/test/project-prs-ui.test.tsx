// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { linkKey } from "../src/prFeed";
import { feedOf, feedPr, tier3Pr } from "./feed-pr";

const { board, waitingLink, documentsLink, hotfixLink } = vi.hoisted(() => {
  const link = (repo: string, number: number) => `https://github.com/ROWSHR/${repo}/pull/${number}`;
  const waitingLink = link("rows-frontend", 101);
  const documentsLink = link("rows-admin", 2151);
  const hotfixLink = link("rows-backend", 103);
  return {
    waitingLink, documentsLink, hotfixLink,
    board: {
      updated_at: "2026-11-26T15:00:00Z",
      decisions: [],
      glance: {
        waiting: [
          { title: "Prepare payroll export", who: "QA", link: waitingLink + "/", base: "payroll" },
          { title: "Undo library failure", who: "QA", link: hotfixLink, base: "main" },
          { title: "Add asset controls", who: "QA", link: link("rows-admin", 109), head: "library/asset-controls" },
          { title: "ROWS-5349 QA follow-up", who: "QA" },
        ],
        others: [
          { title: "ROWS-5350 Add a library filter", author: "ari", who: "Review requested", link: documentsLink },
          { title: "Payroll closed PR", author: "ari", who: "Review requested", link: link("rows-backend", 104) },
        ],
        tickets: [],
      },
    },
  };
});
vi.mock("../src/data/board", () => ({ board }));

class TestStream extends EventTarget {
  static instances: TestStream[] = [];
  readyState = 0;
  constructor() {
    super();
    TestStream.instances.push(this);
  }
  close() {}
}

const section = (project: string) => document.querySelector<HTMLElement>(`[data-section="${project}-prs"]`)!;
const rows = (project: string) => [...section(project).querySelectorAll<HTMLTableRowElement>("[data-project-pr]")];
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.resetModules();
  TestStream.instances = [];
  vi.stubGlobal("EventSource", TestStream);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("splits open PRs between project tabs and keeps Tier 3 and Hotfixes", async () => {
  const { default: Tabs } = await import("../src/Tabs");
  render(<Tabs />);
  const head = "1234567890abcdef1234567890abcdef12345678";
  const feedOnly = feedPr(105, {
    title: "New payroll review", author: "avi", mine: false, head: "payroll/report", head_oid: head,
    ci: "pending", updated_at: "2026-11-27T15:00:00Z",
  });
  const feed = feedOf([
    feedPr(101, { repo: "rows-frontend", link: waitingLink, base: "payroll", head_oid: head, ci: "passing" }),
    feedPr(2151, { repo: "rows-admin", link: documentsLink, author: "ari", mine: false, head: "feature/rows-5350",
      reviewers: [{ login: "ari", state: "APPROVED", at: "", commit: "", on_head: true, requested: false }] }),
    feedPr(103, { link: hotfixLink, head: "library/rollback", base: "main" }),
    feedPr(104, { base: "payroll", state: "CLOSED" }),
    feedOnly,
    { ...feedOnly, link: feedOnly.link + "/?tracking=1" },
    feedPr(106, { title: "Merged library PR", head: "documents/migrate", state: "MERGED" }),
    feedPr(107, { title: "Unrelated library PR", head: "library/assets", involves: false }),
    feedPr(108, { title: "Docs admin feed PR", repo: "rows-admin", head: "library/assets" }),
  ], {
    tier3_reviews: [tier3Pr(2151, { link: documentsLink, title: board.glance.others[0].title, repo: "rows-admin" })],
  });
  expect(TestStream.instances).toHaveLength(1);
  act(() => TestStream.instances[0].dispatchEvent(new MessageEvent("feed", { data: JSON.stringify(feed) })));
  tab("Payroll project");

  expect(within(section("payroll")).getByRole("heading", { name: "Pull requests 2" })).toBeTruthy();
  expect(rows("payroll").map((row) => row.dataset.projectPr)).toEqual([linkKey(feedOnly.link), linkKey(waitingLink)]);
  expect(section("payroll").previousElementSibling?.matches(".project-details")).toBe(true);
  expect(section("payroll").nextElementSibling).toBeNull();

  tab("Documents Project");
  expect(within(section("documents")).getByRole("heading", { name: "Pull requests 4" })).toBeTruthy();
  expect(rows("documents").at(-1)?.textContent).toContain("ROWS-5349 QA follow-up");
  expect(within(rows("documents")[0]).getByRole("link", { name: "ROWS-5350" }).getAttribute("href"))
    .toBe("https://linear.app/rows/issue/ROWS-5350");
  expect(rows("documents")[0].textContent).toContain("rows-admin #2151");
  expect(rows("documents")[0].textContent).toMatch(/approved/);

  tab("PRs");
  const prs = screen.getByRole("tabpanel");
  expect(prs.querySelector("[data-tier3-pr]")?.getAttribute("data-tier3-pr")).toBe(linkKey(documentsLink));
  expect(prs.querySelector("[data-hotfix-orphan]")?.getAttribute("data-hotfix-orphan")).toBe(linkKey(hotfixLink));
  expect(prs.querySelectorAll('section[data-section]:not([data-section="hotfix"]) li.row')).toHaveLength(0);
  expect(TestStream.instances).toHaveLength(1);
});

it("shows the empty state when either project has no feed or board rows", async () => {
  const { PayrollTab } = await import("../src/PayrollTab");
  const { DocumentsTab } = await import("../src/DocumentsTab");
  render(<><PayrollTab /><DocumentsTab /></>);
  for (const project of ["payroll", "documents"]) {
    expect(within(section(project)).getByRole("heading", { name: "Pull requests 0" })).toBeTruthy();
    expect(within(section(project)).getByText("Nothing here.")).toBeTruthy();
  }
});
