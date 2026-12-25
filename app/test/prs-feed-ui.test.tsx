// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../src/data/types";
import type { HotfixTicket, HotfixTicketPr, PrFeed } from "../src/feedTypes";
import { HOTFIX_STATE_ROUTE } from "../src/hotfixStateApi";
import { linkKey } from "../src/prFeed";
import { prsPanel, sectionHeadings, selectPrView, withPrs } from "./board-with-prs";
import { feedOf, feedPr, isRepoQuery, repoPage } from "./feed-pr";
import fixture from "./fixtures/pr-1986.json";
import { HOTFIX_SEARCH_QUERY, SEARCH_QUERY, fetchPrs, normalizePr } from "../server/feed";

const link = (n: number) => `https://github.com/ROWSHR/rows-backend/pull/${n}`;

const state = vi.hoisted(() => ({ board: undefined as unknown }));
vi.mock("../src/data/board", () => ({
  get board() {
    return state.board;
  },
}));
vi.mock("../src/data/payroll-testable", () => ({ payrollTestable: { updated_at: "2026-11-10T09:00:00.000Z", items: [] } }));

// A stand-in for the browser's EventSource that the test drives by hand.
class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];
  readyState = 0;
  constructor(public url: string) {
    super();
    FakeEventSource.instances.push(this);
  }
  close() {
    this.readyState = 2;
  }
  feed(f: PrFeed) {
    this.readyState = 1;
    this.dispatchEvent(new MessageEvent("feed", { data: JSON.stringify(f) }));
  }
}

const glance: Board["glance"] = {
  waiting: [
    { title: "Seed tax tiers (#2100)", who: "QA", link: link(2100) },
    { title: "Payroll BE-38b: reminder (#2070)", who: "Allen's review", link: `${link(2070)}/` },
  ],
  others: [
    { title: "Useful Slack log alerts (#1986)", author: "zedatrix", who: "Cally's check", link: link(1986), hot: true },
    { title: "Payroll FE-22a: submit (#1769)", author: "zedatrix", who: "Your review requested", link: link(1769) },
    // Zach's PR moves to Payroll when the feed reveals its base.
    { title: "Home double shift later half flag (#1978)", author: "Zach", who: "Your review requested", link: link(1978) },
  ],
  tickets: [{ id: "ROWS-1", title: "Ticket A", status: "In Review", link: "https://linear.app/rows/issue/ROWS-1" }],
};

const allen = { login: "allenmabraham", state: "CHANGES_REQUESTED", at: "", commit: "05e27559", on_head: false, requested: true } as const;

const rich = feedPr(1986, {
  base: "dev",
  ci: "failing",
  failing_checks: 2,
  review_decision: "CHANGES_REQUESTED",
  reviewers: [allen],
  labels: [
    { name: "backend", color: "1d76db" },
    { name: "needs QA", color: "not-a-color" },
  ],
  comments: 5,
  additions: 120,
  deletions: 7,
  unresolved_count: 3,
  unresolved: [
    { author: "cally", path: "app/Alerts.php", body: "<img src=x onerror=alert(1)>\nsecond line", url: "https://github.com/ROWSHR/rows-backend/pull/1986#discussion_r1" },
    { author: "vlad", path: "", body: "Looks off", url: "https://evil.example/phish" },
  ],
});
const feed = feedOf([
  rich,
  feedPr(2100, {
    base: "payroll",
    ci: "passing",
    comments: 1,
    failing_checks: 1,
    review_decision: "CHANGES_REQUESTED",
    reviewers: [{ ...allen, on_head: true, requested: false }],
    unresolved_count: 1,
    unresolved_more: true,
    unresolved: [{ author: "vlad", path: "db/tiers.sql", body: "Seed order matters", url: "" }],
  }),
  feedPr(2070, { base: "dev", ci: "pending" }),
  feedPr(1978, { author: "zach", mine: false, base: "payroll", ci: "passing", comments: 2 }),
  // Feed-only rows: one belongs to Payroll, the other to Additional GitHub PRs.
  feedPr(4242, { title: "Feed only PR", base: "payroll" }),
  feedPr(4243, { title: "Feed only dev PR" }),
]);

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.resetModules();
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "");
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in tests"))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function renderPrs(f?: PrFeed, g = glance) {
  state.board = { updated_at: "2026-11-10T09:00:00.000Z", decisions: [], glance: g };
  const { default: App } = await import("../src/App");
  const BoardAndPrs = withPrs(App);
  render(<BoardAndPrs />);
  if (f) push(f);
}
const detailsGlance = {
  ...glance,
  waiting: [glance.waiting[0], { ...glance.waiting[1], title: "Reminder (#2070)" }],
  others: [glance.others![0], { ...glance.others![1], title: "Submit settings (#1769)" }, glance.others![2]],
};
const detailsFeed = { ...feed, prs: feed.prs.map((pr) => [2100, 1978].includes(pr.number) ? { ...pr, base: "dev" } : pr) };
const push = (f: PrFeed) => act(() => FakeEventSource.instances[0].feed(f));

const row = (title: string) => [...prsPanel().querySelectorAll<HTMLElement>("li.row")].find((r) => r.querySelector(".title")?.textContent === title)!;
const chips = (r: HTMLElement) => [...r.querySelectorAll(".pr-chips .chip")].map((c) => c.textContent);
const titles = (name: RegExp) => [...within(selectPrView(name)).getByRole("heading", { name }).closest("section")!.querySelectorAll("li.row .title")].map((t) => t.textContent);

describe("PRs tab with the GitHub feed", () => {
  it("before any feed: rows are as before (no chips, no chevron) and sections come from titles", async () => {
    await renderPrs();
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 1", "Non-payroll PRs 2", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 0"]);
    expect(prsPanel().querySelectorAll(".pr-chips, .chev-btn, .pr-detail")).toHaveLength(0);
    expect(prsPanel().querySelector(".pr-feed-status")?.textContent).toBe("PR details from GitHub: not loaded yet");
  });

  it("excludes project PRs from board and feed views while keeping #1986 HOT", async () => {
    await renderPrs(feed);
    expect(sectionHeadings()).toEqual(["Tier 3 Reviews 0", "Hotfixes 0", "Review requests 0", "Non-payroll PRs 1", "Tickets with no PR yet 1", "Other repos 0", "Additional GitHub PRs 1"]);
    expect(titles(/^Non-payroll PRs/)).toEqual(["Useful Slack log alerts (#1986)"]);
    expect(titles(/^Additional GitHub PRs/)).toEqual(["Feed only dev PR"]);
    const links = [...prsPanel().querySelectorAll("a")].map((a) => linkKey(a.href));
    for (const number of [2100, 2070, 1769, 1978, 4242]) expect(links).not.toContain(linkKey(link(number)));
    expect(within(prsPanel()).getByRole("heading", { level: 2 }).textContent).toMatch(/PRs\s*2/);
    const hot = row("Useful Slack log alerts (#1986)");
    expect(hot.querySelector(".hot-badge")?.textContent).toBe("HOT");
    expect(hot.classList.contains("hot")).toBe(true);
    expect([...prsPanel().querySelectorAll('section:not([data-section="additional"]) li.row .title')]
      .map((title) => title.textContent)).not.toContain("Feed only PR");
  });

  it("shows a separate PR number link in Additional GitHub PRs", async () => {
    await renderPrs(feed);
    const additional = selectPrView(/^Additional GitHub PRs/);
    const prNumber = await within(additional).findByRole("link", { name: "BE #4243" });
    expect(prNumber.parentElement).toBe(row("Feed only dev PR"));
    expect(prNumber.getAttribute("href")).toBe(link(4243));
    expect(prNumber.getAttribute("target")).toBe("_blank");
  });

  it("shows hotfix authors and target branches for board and feed-only rows", async () => {
    const releaseDraft = {
      number: 1603, title: "Draft release fix", url: "https://github.com/ROWSHR/rows-frontend/pull/1603",
      repository: { name: "rows-frontend" }, author: { login: "release-author" }, baseRefName: "release-v0.1.13", isDraft: true,
    };
    const review = { ...releaseDraft, number: 1978, url: link(1978), repository: { name: "rows-backend" }, author: { login: "zach" }, baseRefName: "main" };
    const own = { ...review, number: 2100, url: link(2100), author: { login: "zedatrix" }, baseRefName: "master" };
    const main = { ...releaseDraft, number: 1606, title: "Main fix", baseRefName: "main", url: "https://github.com/ROWSHR/rows-frontend/pull/1606" };
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      const involved = args.includes(`q=${SEARCH_QUERY}`);
      if (!involved) expect(args).toContain(`q=${HOTFIX_SEARCH_QUERY}`);
      const nodes = involved ? [review, own] : [
        releaseDraft,
        main,
        { ...releaseDraft, number: 1604, title: "Stranger's regular PR", baseRefName: "develop", url: "https://github.com/ROWSHR/rows-frontend/pull/1604" },
        { ...releaseDraft, number: 1605, title: "HotFix!", baseRefName: "dev", url: "https://github.com/ROWSHR/rows-frontend/pull/1605" },
        review,
      ];
      return JSON.stringify({ data: { viewer: { login: "zedatrix" }, search: { nodes, pageInfo: { hasNextPage: false } } } });
    });
    expect(result.prs.map((pr) => pr.number)).toEqual([1978, 2100, 1603, 1606]);
    await renderPrs(feedOf(result.prs), {
      ...glance,
      waiting: glance.waiting.map((pr) => pr.link === own.url ? { ...pr, base: "main" } : pr),
    });
    expect(titles(/^Hotfixes/)).toEqual(["Seed tax tiers (#2100)", "Draft release fix", "Main fix"]);
    const hotfixes = within(prsPanel()).getByRole("heading", { name: /^Hotfixes/ }).closest("section")!;
    expect(within(hotfixes).getAllByTitle("Target branch")).toHaveLength(3);
    expect([...hotfixes.querySelectorAll("li.row .target-branch")].map((cell) => cell.textContent))
      .toEqual(["master", "release-v0.1.13", "main"]);
    expect(prsPanel().querySelector('[data-section]:not([data-section="hotfix"]) .target-branch')).toBeNull();
    expect(row("Seed tax tiers (#2100)").querySelector(".meta")?.textContent).toBe("zedatrix · QA");
    expect(row("Draft release fix").querySelector(".meta")?.textContent).toBe("release-author");
    const prNumber = within(row("Draft release fix")).getByRole("link", { name: "FE #1603" });
    expect(prNumber.getAttribute("href")).toBe(releaseDraft.url);
    expect(titles(/^Review requests/)).toEqual(["Home double shift later half flag (#1978)"]);
    expect(prsPanel().querySelector('[data-section="additional"] li.row')).toBeNull();
    push(feedOf(result.prs.map((pr) => pr.number === own.number ? { ...pr, base: " " } : pr)));
    expect(row("Seed tax tiers (#2100)").querySelector(".target-branch")?.textContent).toBe("main");
  });

  it("shows pinned PRs only in Hotfixes with their GitHub target, author and number", async () => {
    const review = feedPr(1978, { base: "dev", author: "zach", mine: false, pinned_hotfix: true });
    const dev = feedPr(1844, { title: "Tracked dev hotfix", base: "dev", author: "dev-author", mine: false, involves: false, pinned_hotfix: true });
    const payroll = feedPr(4242, { title: "Tracked payroll hotfix", base: "payroll", pinned_hotfix: true });
    await renderPrs(feedOf([review, dev, payroll]), {
      ...glance,
      waiting: [...glance.waiting, { ...glance.others![2], base: "main" }],
    });
    expect(titles(/^Hotfixes/)).toEqual(expect.arrayContaining([dev.title, payroll.title, glance.others![2].title]));
    for (const pr of [review, dev, payroll]) {
      const numbers = within(prsPanel()).getAllByRole("link", { name: `BE #${pr.number}` });
      expect(numbers).toHaveLength(1);
      const pinned = numbers[0].closest("li")!;
      expect(pinned.closest("section")?.dataset.section).toBe("hotfix");
      expect(pinned.querySelector(".target-branch")?.textContent).toBe(pr.base);
      expect(pinned.querySelector(".meta")?.textContent).toContain(pr.author);
    }
    expect(prsPanel().querySelector('[data-section="additional"] li.row')).toBeNull();
    push({ ...feedOf([dev, payroll]), closed_hotfix_pins: [review.link] });
    expect(within(prsPanel()).queryByRole("link", { name: "BE #1978" })).toBeNull();
  });

  it("shows label and Linear hotfixes once with their dev target and PR number", async () => {
    const labels = [{ name: "Hotfix ⚠️", color: "ff0000" }];
    const prs = [
      feedPr(1978, { author: "zach", involves: true, labels }),
      feedPr(1844, { involves: false, labels }),
      feedPr(1845, { involves: true, linear_hotfix: true }),
    ];
    await renderPrs(feedOf(prs));
    selectPrView(/^Hotfixes/);
    expect(prsPanel().querySelector('[data-section="additional"] li.row')).toBeNull();
    for (const pr of prs) {
      const numbers = within(prsPanel()).getAllByRole("link", { name: `BE #${pr.number}` });
      expect(numbers).toHaveLength(1);
      const hotfix = numbers[0].closest("li")!;
      expect(hotfix.closest("section")?.dataset.section).toBe("hotfix");
      expect(hotfix.querySelector(".target-branch")?.textContent).toBe("dev");
    }
  });

  const ticket = (id: string, prs: HotfixTicketPr[] = []): HotfixTicket => ({
    id, url: `https://linear.app/rows/issue/${id}`, title: `Restore login (${id})`, status: "In Progress", completed: false, prs,
  });
  const readyGroup = ticket("ROWS-6119", [
    { repo: "rows-frontend", number: 8, link: "https://github.com/ROWSHR/rows-frontend/pull/8", title: "Ship frontend", base: "main", state: "MERGED" },
    { repo: "rows-backend", number: 9, link: link(9), title: "First attempt", base: "dev", state: "CLOSED" },
    { repo: "rows-backend", number: 1844, link: link(1844), title: "Roll forward", base: "release-3", state: "OPEN" },
  ]);
  const groupedOpen = feedPr(1844, { title: "Roll forward", state: "OPEN", pinned_hotfix: true, base: "release-3" });
  const orphan = feedPr(1850, { title: "Standalone repair", state: "OPEN", base: "main", involves: false });
  const hotfixRows = () => prsPanel().querySelector<HTMLElement>('[data-section="hotfix"]')!;
  const ticketRow = (id: string) => hotfixRows().querySelector<HTMLElement>(`[data-hotfix-ticket="${id}"]`);
  const orphanRow = () => hotfixRows().querySelector<HTMLElement>("[data-hotfix-orphan]");

  it("shows Linear parents, state and repo on nested PRs, and keeps Ready tickets visible", async () => {
    const openOnly = ticket("ROWS-8", [{
      repo: "rows-backend", number: 1, link: link(1), title: "Another fix", base: "dev", state: "OPEN",
    }]);
    const legacyMerge = feedPr(1910, { title: "Legacy merged-only PR", state: "MERGED", merged_hotfix: true, linear_hotfix: true });
    await renderPrs(feedOf([groupedOpen, orphan, legacyMerge], {
      hotfix_tickets: [ticket("ROWS-99"), ticket("ROWS-101"), openOnly, readyGroup],
    }));
    selectPrView(/^Hotfixes/);
    expect(sectionHeadings()[1]).toBe("Hotfixes 5");
    expect([...hotfixRows().querySelectorAll<HTMLElement>("[data-hotfix-ticket]")].map((el) => el.dataset.hotfixTicket))
      .toEqual(["ROWS-6119", "ROWS-8", "ROWS-101", "ROWS-99"]);
    const ready = ticketRow(readyGroup.id)!;
    const linear = within(ready).getByRole("link", { name: /ROWS-6119 Restore login/ });
    expect(linear.getAttribute("href")).toBe(readyGroup.url);
    expect(linear.getAttribute("target")).toBe("_blank");
    expect(linear.getAttribute("rel")).toBe("noopener noreferrer");
    const status = within(ready).getByText("Linear: In Progress");
    expect(status.getAttribute("title")).toBe("Linear status");
    expect(status.closest('button, [role="button"]')).toBeNull();
    expect(within(ready).getByRole("button", { name: "Done ROWS-6119" })).toBeTruthy();
    expect(within(ready).getByRole("button", { name: "Dismiss ROWS-6119" })).toBeTruthy();
    expect(ready.dataset.ready).toBe("true");
    expect(within(ready).getByText("Ready").getAttribute("title")).toBe("ready to clear");
    expect(within(ticketRow("ROWS-101")!).getByText("No PRs yet")).toBeTruthy();
    expect(ticketRow("ROWS-8")!.dataset.ready).toBeUndefined();

    const children = within(ready).getByRole("list", { name: "Pull requests for ROWS-6119" });
    const rows = [...children.querySelectorAll<HTMLElement>("[data-hotfix-pr]")];
    expect(rows.map((r) => r.dataset.prState)).toEqual(["OPEN", "MERGED", "CLOSED"]);
    for (const [index, child] of [readyGroup.prs[2], readyGroup.prs[0], readyGroup.prs[1]].entries()) {
      const nested = within(rows[index]);
      expect(nested.getByRole("link", { name: `#${child.number} ${child.title}` }).getAttribute("href")).toBe(child.link);
      expect(nested.getByText(child.repo.replace("rows-", ""))).toBeTruthy();
      expect(nested.getByText(child.base)).toBeTruthy();
      expect(nested.getByText(child.state.toLowerCase())).toBeTruthy();
    }
    expect(hotfixRows().querySelectorAll("[data-hotfix-orphan]")).toHaveLength(1);
    expect(within(hotfixRows()).queryByText(legacyMerge.title)).toBeNull();
  });

  it("optimistically clears Done and Dismiss rows, POSTs their keys, and rolls back a failed write", async () => {
    const posts: Array<{ key: string; action: string }> = [];
    const done: string[] = [];
    const dismissed: string[] = [];
    let settle: ((reply: Response) => void) | undefined;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      if (path !== HOTFIX_STATE_ROUTE) return new Response(null, { status: 404 });
      if (init?.method !== "POST") return Response.json({ done, dismissed });
      posts.push(JSON.parse(String(init.body)));
      return new Promise<Response>((resolve) => { settle = resolve; });
    }));
    const update = async (reply: Response) => act(async () => { settle!(reply); });
    const dismiss = ticket("ROWS-3");
    await renderPrs(feedOf([groupedOpen, orphan], { hotfix_tickets: [readyGroup, dismiss] }));
    selectPrView(/^Hotfixes/);

    fireEvent.click(within(ticketRow(readyGroup.id)!).getByRole("button", { name: "Done ROWS-6119" }));
    expect(ticketRow(readyGroup.id)).toBeNull();
    expect(within(hotfixRows()).queryByText(groupedOpen.title)).toBeNull();
    expect(posts[0]).toEqual({ key: readyGroup.id, action: "done" });
    done.push(readyGroup.id);
    await update(Response.json({ ok: true, done, dismissed }));

    fireEvent.click(within(ticketRow(dismiss.id)!).getByRole("button", { name: "Dismiss ROWS-3" }));
    expect(ticketRow(dismiss.id)).toBeNull();
    expect(posts[1]).toEqual({ key: dismiss.id, action: "dismiss" });
    dismissed.push(dismiss.id);
    await update(Response.json({ ok: true, done, dismissed }));

    const standalone = within(orphanRow()!);
    expect(standalone.getByRole("link", { name: /Standalone repair/ }).getAttribute("href")).toBe(orphan.link);
    expect(standalone.getByRole("link", { name: "BE #1850" })).toBeTruthy();
    expect(standalone.getByText("No Linear ticket")).toBeTruthy();
    expect(standalone.getByText("open")).toBeTruthy();
    expect(standalone.getByText("main")).toBeTruthy();
    expect(standalone.getByRole("button", { name: "Done Standalone repair" })).toBeTruthy();
    fireEvent.click(standalone.getByRole("button", { name: "Dismiss Standalone repair" }));
    expect(orphanRow()).toBeNull();
    expect(posts[2]).toEqual({ key: linkKey(orphan.link), action: "dismiss" });
    await update(new Response(null, { status: 500 }));
    expect(orphanRow()).toBeTruthy();
    expect(within(hotfixRows()).getByRole("alert").textContent).toContain("Could not mark");
    expect(sectionHeadings()[1]).toBe("Hotfixes 1");
  });

  it("loads saved clear state and refreshes it on feed events, even for the same feed JSON", async () => {
    const remote = { done: [readyGroup.id], dismissed: [] as string[] };
    const fetchState = vi.fn(async (path: string) => path === HOTFIX_STATE_ROUTE
      ? Response.json(remote) : new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchState);
    const snapshot = feedOf([groupedOpen, orphan], { hotfix_tickets: [readyGroup] });
    await renderPrs(snapshot);
    selectPrView(/^Hotfixes/);
    await waitFor(() => expect(ticketRow(readyGroup.id)).toBeNull());
    expect(fetchState).toHaveBeenCalledWith(HOTFIX_STATE_ROUTE, { cache: "no-store" });
    expect(orphanRow()?.dataset.hotfixOrphan).toBe(linkKey(orphan.link));
    expect(within(hotfixRows()).queryByText(groupedOpen.title)).toBeNull();
    remote.done = [];
    remote.dismissed = [linkKey(orphan.link)];
    push(snapshot);
    await waitFor(() => expect(ticketRow(readyGroup.id)).toBeTruthy());
    expect(orphanRow()).toBeNull();
  });

  it("falls back to open orphan rows on an older feed without tickets", async () => {
    const legacy = feedPr(25, { title: "Legacy merge", base: "dev", merged_hotfix: true, state: "MERGED" });
    await renderPrs(feedOf([legacy, orphan]));
    selectPrView(/^Hotfixes/);
    expect(sectionHeadings()[1]).toBe("Hotfixes 1");
    expect(hotfixRows().querySelector("[data-hotfix-ticket]")).toBeNull();
    expect(within(orphanRow()!).getByRole("button", { name: "Done Standalone repair" })).toBeTruthy();
    expect(within(prsPanel()).queryByText(legacy.title)).toBeNull();
  });

  it("gives Review requests rows the chevron, chips, flame and origin label like every row", async () => {
    await renderPrs(detailsFeed, detailsGlance);
    expect(titles(/^Review requests/)).toEqual(["Home double shift later half flag (#1978)"]);
    const r = row("Home double shift later half flag (#1978)");
    expect([...r.querySelector(".row-lead")!.children].map((c) => c.className)).toEqual(["chev-btn", "hot-flame"]);
    expect(chips(r)).toEqual(["CI passing", "2 comments"]);
    expect(r.querySelector(".origin")?.textContent).toBe("Others' PRs with you");
    expect(r.querySelector(".repo-chip")).toBeNull();
    // The feed's login decides whose PRs are "mine": signed in as someone else, every zedatrix row is a review request.
    push({ ...detailsFeed, github: { ...detailsFeed.github, login: "someone-else" } });
    expect(titles(/^Review requests/)).toHaveLength(5);
  });

  it("shows reason, CI, label, comment and line chips under the title", async () => {
    await renderPrs(detailsFeed, detailsGlance);
    selectPrView(/^Non-payroll PRs/);
    const r = row("Useful Slack log alerts (#1986)");
    expect(chips(r)).toEqual(["changes requested by Allen · re-review requested", "2 failing checks", "3 open threads", "CI failing", "backend", "needs QA", "5 comments", "+120 −7"]);
    expect([...r.querySelectorAll(".reason-chip")].map((c) => c.textContent)).toEqual(["changes requested by Allen · re-review requested", "2 failing checks", "3 open threads"]);
    expect(r.querySelector(".ci-chip")!.className).toBe("chip ci-chip ci-failing");
    const [tinted, plain] = [...r.querySelectorAll<HTMLElement>(".label-chip")];
    expect(tinted.style.backgroundColor).toBe("rgba(29, 118, 219, 0.18)");
    expect(plain.getAttribute("style")).toBeNull();
    expect(r.querySelector(".lines-chip .add")?.textContent).toBe("+120");
    expect(r.querySelector(".lines-chip .del")?.textContent).toBe("−7");
    // Chips sit under the title, inside the row's link, above the origin label.
    const main = r.querySelector("a.item .pr-main")!;
    expect([...main.children].map((c) => c.className)).toEqual(["pr-line", "pr-chips", "origin"]);
    expect(r.querySelector(".meta")?.textContent).toBe("zedatrix · Cally's check");

    // Singular forms, CI passing; zero comments and zero lines show no chip; CI none shows no chip.
    expect(chips(row("Seed tax tiers (#2100)"))).toEqual(["changes requested by Allen", "1 failing check", "1+ open threads", "CI passing", "1 comment"]);
    expect(row("Seed tax tiers (#2100)").querySelector(".reason-chip")?.textContent).toBe("changes requested by Allen");
    expect(chips(row("Reminder (#2070)"))).toEqual(["CI pending"]);
    push(feedOf([feedPr(2070)]));
    expect(chips(row("Reminder (#2070)"))).toEqual([]);
  });

  it("lets chip text wrap without clipping", () => {
    const styles = readFileSync("src/styles.css", "utf8");
    const chipRule = styles.match(/^\.chip\s*\{([^}]*)\}/m)?.[1];
    expect(chipRule).toMatch(/white-space:\s*normal\s*;/);
    expect(chipRule).not.toMatch(/\boverflow:\s*hidden\b|\btext-overflow:\s*ellipsis\b/);
  });

  it("shows #1986's three reviewers and the reviewer's thread from the captured GitHub response", async () => {
    const first = fixture.threadNodes[0].comments.nodes[0];
    const pr = normalizePr(fixture.pullRequest, fixture.viewer.login, new Map([[fixture.threadNodes[0].id, first]]));
    await renderPrs(feedOf([pr]));
    selectPrView(/^Non-payroll PRs/);
    const r = row("Useful Slack log alerts (#1986)");
    expect(chips(r)).toEqual(["changes requested by example-user-1 · re-review requested", "1 open thread", "87 comments"]);
    fireEvent.click(within(r).getByRole("button", { name: "Show details" }));
    const detail = r.querySelector<HTMLElement>(".pr-detail")!;
    expect(within(detail).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Reviewers", "Open threads 1"]);
    expect([...detail.querySelectorAll(".pr-reviewers li")].map((li) => li.textContent)).toEqual([
      "example-user-1: changes requested (on older head 05e27559, re-review requested)",
      "example-user-2: commented",
      "example-user-3: approved",
    ]);
    expect(detail.querySelector(".pr-thread-head")?.textContent).toContain(`example-user-2 on ${first.path}`);
    expect(detail.querySelector(".pr-text")?.textContent).toBe(first.body);
    expect(prsPanel().textContent).not.toContain("awaiting re-review");
    expect(r.querySelector(".meta")?.textContent).toBe("zedatrix · Cally's check");
  });

  it("leaves unmatched rows as before, with only the HOT flame in the lead", async () => {
    await renderPrs(detailsFeed, detailsGlance);
    selectPrView(/^Non-payroll PRs/);
    const r = row("Submit settings (#1769)");
    expect(r.className).toBe("row has-lead");
    expect(r.querySelector(".chev-btn, .pr-chips")).toBeNull();
    expect([...r.querySelector(".row-lead")!.children].map((c) => c.className)).toEqual(["hot-flame"]);
    expect([...r.querySelector(".pr-main")!.children].map((c) => c.className)).toEqual(["pr-line", "origin"]);
  });

  it("opens details with the chevron, without following the row link, and keeps them open through live updates", async () => {
    await renderPrs(feed);
    selectPrView(/^Non-payroll PRs/);
    const chev = () => within(row("Useful Slack log alerts (#1986)")).getByRole("button", { name: "Show details" });
    expect(chev().getAttribute("aria-expanded")).toBe("false");
    expect(chev().closest("a")).toBeNull();
    expect(chev().tagName).toBe("BUTTON");
    expect(row("Useful Slack log alerts (#1986)").querySelector(".pr-detail")).toBeNull();

    fireEvent.click(chev());
    expect(chev().getAttribute("aria-expanded")).toBe("true");
    const detail = row("Useful Slack log alerts (#1986)").querySelector<HTMLElement>(".pr-detail")!;
    expect(chev().getAttribute("aria-controls")).toBe(detail.id);
    expect(detail.closest("a")).toBeNull();

    selectPrView(/^Review requests/);
    expect(detail.closest("[hidden]")).toBeTruthy();
    selectPrView(/^Non-payroll PRs/);
    expect(chev().getAttribute("aria-expanded")).toBe("true");

    // A live update that changes the PR keeps it open, with the new data.
    push(feedOf([{ ...rich, unresolved: [{ ...rich.unresolved[0], body: "Rewritten" }] }]));
    expect(chev().getAttribute("aria-expanded")).toBe("true");
    expect(row("Useful Slack log alerts (#1986)").querySelector(".pr-detail .pr-text")?.textContent).toBe("Rewritten");

    fireEvent.click(chev());
    expect(row("Useful Slack log alerts (#1986)").querySelector(".pr-detail")).toBeNull();
  });

  it("renders the human unresolved comments as plain text, with no description, linking only to https://github.com", async () => {
    await renderPrs(feed);
    selectPrView(/^Non-payroll PRs/);
    fireEvent.click(within(row("Useful Slack log alerts (#1986)")).getByRole("button", { name: "Show details" }));
    const detail = row("Useful Slack log alerts (#1986)").querySelector<HTMLElement>(".pr-detail")!;
    expect(detail.querySelector("img, script")).toBeNull();
    expect(detail.textContent).not.toMatch(/Description/);
    const texts = [...detail.querySelectorAll(".pr-text")].map((p) => p.textContent);
    expect(texts).toEqual(["<img src=x onerror=alert(1)>\nsecond line", "Looks off"]);
    expect(within(detail).getByRole("heading", { name: "Open threads 3" })).toBeTruthy();
    const heads = [...detail.querySelectorAll(".pr-thread-head")];
    expect(heads.map((h) => h.textContent)).toEqual(["cally on app/Alerts.php · View on GitHub", "vlad on the PR"]);
    const links = [...detail.querySelectorAll("a")];
    expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")])).toEqual([
      ["View on GitHub", "https://github.com/ROWSHR/rows-backend/pull/1986#discussion_r1", "_blank", "noopener noreferrer"],
    ]);
    expect(detail.textContent).toContain("1 more on GitHub.");
  });

  it("says No human reviews or open threads. when the PR has none, and N+ when there may be more", async () => {
    await renderPrs(detailsFeed, detailsGlance);
    selectPrView(/^Non-payroll PRs/);
    fireEvent.click(within(row("Reminder (#2070)")).getByRole("button", { name: "Show details" }));
    const detail = row("Reminder (#2070)").querySelector(".pr-detail")!;
    expect(detail.textContent).toBe("No human reviews or open threads.");
    expect(detail.querySelector(".pr-threads")).toBeNull();
    fireEvent.click(within(row("Seed tax tiers (#2100)")).getByRole("button", { name: "Show details" }));
    expect(within(row("Seed tax tiers (#2100)")).getByRole("heading", { name: "Open threads 1+" })).toBeTruthy();
  });

  it("shows when the feed last ran in Eastern time, and a GitHub error without hiding the rows", async () => {
    await renderPrs(feed);
    selectPrView(/^Non-payroll PRs/);
    const status = () => prsPanel().querySelector(".pr-feed-status")!;
    expect(status().textContent).toBe("Last updated 10:04 AM ET");
    expect(status().querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-26T15:04:00Z");
    expect(within(prsPanel()).queryByRole("status")).toBeNull();

    push({ ...feed, github: { ok: false, login: "zedatrix", error: "gh: HTTP 502", last_ok: feed.fetched_at } });
    expect(within(prsPanel()).getByRole("status").textContent).toBe("GitHub feed error: gh: HTTP 502, showing last good data");
    expect(chips(row("Useful Slack log alerts (#1986)"))).toContain("CI failing");
  });
});

describe("asking the server for a fresh feed", () => {
  const refreshes = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "/__ab/feed/refresh");

  async function renderTabs(hash: string) {
    window.history.replaceState(null, "", `/${hash}`);
    state.board = { updated_at: "2026-11-10T09:00:00.000Z", decisions: [], glance };
    const { default: Tabs } = await import("../src/Tabs");
    render(<Tabs />);
  }

  it("posts /__ab/feed/refresh when the PRs tab is selected, never while it is hidden, and ignores the failure", async () => {
    await renderTabs("");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(refreshes()).toHaveLength(0);
    fireEvent.click(screen.getByRole("tab", { name: "PRs" }));
    await waitFor(() => expect(refreshes()).toHaveLength(1));
    expect(refreshes()[0][1]).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    // The fetch mock rejects; the tab keeps working. A focus within 30 seconds is debounced.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(refreshes()).toHaveLength(1);
    expect(sectionHeadings()).toHaveLength(7);
  });

  it.each(["#prs", "#payroll", "#documents"])("posts once on a load at %s", async (hash) => {
    await renderTabs(hash);
    await waitFor(() => expect(refreshes()).toHaveLength(1));
  });
});
