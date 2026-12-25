import { describe, expect, it } from "vitest";
import type { Board, OtherPR, WaitingItem } from "../src/data/types";
import type { PrFeedItem } from "../src/feedTypes";
import { feedByLink } from "../src/prFeed";
import {
  classifyPr,
  DEFAULT_LOGIN,
  isHotfixLabel,
  isReviewRequest,
  MAIN_REPOS,
  otherRepoOf,
  PR_ORIGIN_LABEL,
  PR_SECTIONS,
  prSections,
  sortPrRows,
  testablePayrollLinks,
  type PrRow,
} from "../src/prs";
import { feedPr } from "./feed-pr";

const BE = "https://github.com/ROWSHR/rows-backend/pull/";
const FE = "https://github.com/ROWSHR/rows-frontend/pull/";
const ADA = "https://github.com/ROWSHR/app-deployment-automation/pull/";
const CRM = "https://github.com/ROWSHR/crm/pull/";

describe("isHotfixLabel", () => {
  it.each(["Hotfix ⚠️", "hot fix 🌶️", "HOT-FIX", "hotfix", "urgent: hotfix please"])("matches %s", (name) => {
    expect(isHotfixLabel(name)).toBe(true);
  });

  it.each(["fix", "hot", undefined, 42])("ignores %s", (name) => {
    expect(isHotfixLabel(name)).toBe(false);
  });
});

describe("classifyPr", () => {
  it("files GitHub and Linear label matches as hotfixes in the main repos at any base", () => {
    const backend = { base: "dev", repo: "rows-backend" };
    expect(classifyPr({ ...backend, labels: [{ name: "Hotfix ⚠️" }] })).toBe("hotfix");
    expect(classifyPr({ ...backend, labels: [{ name: "hot fix 🌶️" }] })).toBe("hotfix");
    expect(classifyPr({ ...backend, linear_hotfix: true })).toBe("hotfix");
    expect(classifyPr({ ...backend, repo: "", hotfix_label: true })).toBe("hotfix");
    expect(classifyPr({ ...backend, repo: "crm", labels: [{ name: "Hotfix ⚠️" }], linear_hotfix: true })).toBe("other_repos");
  });
  it("files every PR outside rows-backend and rows-frontend under Other repos, whatever its branches or title", () => {
    expect(MAIN_REPOS).toEqual(["rows-backend", "rows-frontend"]);
    expect(classifyPr({ base: "main", link: `${CRM}57` })).toBe("other_repos");
    expect(classifyPr({ base: "main", head: "hotfix/x", link: `${CRM}58` })).toBe("other_repos");
    expect(classifyPr({ title: "HotFix! login", base: "main", repo: "crm" })).toBe("other_repos");
    expect(classifyPr({ base: "payroll", repo: "crm" })).toBe("other_repos");
    expect(classifyPr({ title: "Payroll BE-38b: x", link: `${CRM}59` })).toBe("other_repos");
    expect(classifyPr({ head: "hotfix/x", repo: "app-deployment-automation" })).toBe("other_repos");
    expect(classifyPr({ base: "master", repo: "crm" })).toBe("other_repos");
    // The feed's repo wins over the link's.
    expect(classifyPr({ base: "main", repo: "crm", link: `${BE}1` })).toBe("other_repos");
    expect(classifyPr({ base: "main", repo: "rows-backend", link: `${CRM}1` })).toBe("hotfix");
  });

  it("files app-deployment-automation #7 and crm #57 (base main) under Other repos", () => {
    const ada = { base: "main", head: "allen-ainightwatch-redact-payload-fields-0631", title: "Redact sensitive request payload fields sent to Nightwatch", link: `${ADA}7` };
    expect(classifyPr(ada)).toBe("other_repos");
    expect(classifyPr({ ...ada, repo: "app-deployment-automation" })).toBe("other_repos");
    expect(classifyPr({ base: "main", title: "CRM change", link: `${CRM}57` })).toBe("other_repos");
  });

  it("treats an unknown repo as rows-backend or rows-frontend", () => {
    expect(classifyPr({ base: "main" })).toBe("hotfix");
    expect(classifyPr({ base: "dev", link: "https://github.com/o/r/pull/1" })).toBe("other");
    expect(classifyPr({ title: "Payroll BE-38b: x" })).toBe("payroll");
  });

  it("in rows-backend and rows-frontend, files base main, master, release-* and hotfix* as hotfixes", () => {
    for (const base of ["master", "main", " Main ", "release-2026-11", "release-1.4", "hotfix", "hotfix/1.2", "hot-fix-nov"]) {
      expect([base, classifyPr({ base, link: `${BE}1` })]).toEqual([base, "hotfix"]);
      expect([base, classifyPr({ base, repo: "rows-frontend" })]).toEqual([base, "hotfix"]);
    }
    expect(classifyPr({ base: "main", title: "Fix login", link: `${BE}2001` })).toBe("hotfix");
    expect(classifyPr({ base: "master", link: `${FE}1700` })).toBe("hotfix");
    // The feed's repo, else the link's; any case.
    expect(classifyPr({ base: "main", repo: "Rows-Backend" })).toBe("hotfix");
    expect(classifyPr({ base: "main", link: "https://github.com/rowshr/ROWS-FRONTEND/pull/9/" })).toBe("hotfix");
  });

  it("files head hotfix/* and hot-fix/* as hotfixes, whatever the base", () => {
    expect(classifyPr({ head: "hotfix/payroll-tax", base: "payroll" })).toBe("hotfix");
    expect(classifyPr({ head: "hot-fix/login", base: "develop", repo: "rows-backend" })).toBe("hotfix");
    // Only as a prefix.
    expect(classifyPr({ head: "feature/hotfix/x" })).toBe("other");
  });

  it("never files by title: HotFix! alone is not a hotfix", () => {
    expect(classifyPr({ title: "HotFix! Payroll totals off by a cent", link: `${BE}3` }, [])).toBe("other");
    expect(classifyPr({ title: "HotFix! tax rounding", base: "dev", link: `${BE}4` })).toBe("other");
    expect(classifyPr({ title: "hotfix! login", base: "payroll" })).toBe("payroll");
  });

  it("files base payroll as payroll; hotfix rules win over it", () => {
    expect(classifyPr({ base: "payroll", head: "ROWS-5231-ncs", repo: "rows-backend" })).toBe("payroll");
    expect(classifyPr({ base: "payroll", head: "hotfix/x" })).toBe("hotfix");
  });

  it("keeps #1986 (rows-backend, base dev, HOT) in Non-payroll", () => {
    expect(classifyPr({ base: "dev", repo: "rows-backend", title: "Useful Slack log alerts (#1986)", link: `${BE}1986`, hot: true })).toBe("other");
  });

  it("files live rows with no base or head by title: \"Payroll <ticket>\" at the start means payroll", () => {
    expect(classifyPr({ title: "Payroll BE-38b: payroll reminder notification (#2070)", link: `${BE}2070` })).toBe("payroll");
    expect(classifyPr({ title: "Payroll FE-22a: submit this payroll (frontend #1769)" })).toBe("payroll");
    expect(classifyPr({ title: "Payroll QA-01o: ..." })).toBe("payroll");
    expect(classifyPr({ title: "  payroll be-38b: lower case" })).toBe("payroll");
    // Mentioning payroll is not enough.
    expect(classifyPr({ base: "develop", head: "feature/x", title: "Payroll banner moves up" })).toBe("other");
    expect(classifyPr({ title: "Fix payroll rounding (#1234)" })).toBe("other");
    expect(classifyPr({ title: "Payrolls and payrolling" })).toBe("other");
    expect(classifyPr({ title: "Payroll: BE-38b" })).toBe("other");
  });

  it("files a head starting payroll/ as payroll", () => {
    expect(classifyPr({ head: "payroll/ROWS-5300-ncs", title: "NCS sync" })).toBe("payroll");
    expect(classifyPr({ head: " Payroll/x" })).toBe("payroll");
    expect(classifyPr({ head: "ROWS-5300-Payroll-tax", title: "Tax tiers" })).toBe("other");
  });

  it("files a base payroll row with a neutral title as payroll", () => {
    expect(classifyPr({ base: "payroll", title: "Seed tax tiers (#1800)" })).toBe("payroll");
  });

  it("uses the head, title and link payroll rules only when no base is known", () => {
    const link = `${FE}1599`;
    expect(classifyPr({ base: "dev", title: "Payroll BE-38b: payroll reminder notification (#2070)" })).toBe("other");
    expect(classifyPr({ base: "dev", head: "payroll/ROWS-1" })).toBe("other");
    expect(classifyPr({ base: "dev", title: "Side menu", link }, [link])).toBe("other");
    expect(classifyPr({ base: "  ", title: "Payroll BE-38b: x" })).toBe("payroll");
  });

  it("files a link on the Payroll tab's testable list as payroll", () => {
    const links = [`${FE}1599`];
    expect(classifyPr({ title: "Side menu link (#1599)", link: `${FE}1599` }, links)).toBe("payroll");
    expect(classifyPr({ title: "Side menu link (#1599)", link: ` ${FE}1599/ ` }, links)).toBe("payroll");
    expect(classifyPr({ title: "Side menu link (#1600)", link: `${FE}1600` }, links)).toBe("other");
    // By default the list is payroll-testable.ts.
    const first = testablePayrollLinks()[0];
    expect(first).toMatch(/^https:\/\//);
    expect(classifyPr({ title: "Neutral", link: first })).toBe(classifyPr({ title: "Neutral", link: first }, [first]));
  });

  it("lets hotfix win over every payroll rule", () => {
    expect(classifyPr({ base: "master", title: "Fix login redirect", repo: "rows-backend" })).toBe("hotfix");
    expect(classifyPr({ base: "master", title: "Payroll BE-38b: payroll reminder notification (#2070)", repo: "rows-backend" })).toBe("hotfix");
    expect(classifyPr({ head: "hotfix/payroll-x", title: "Payroll BE-40a: totals" })).toBe("hotfix");
    const link = `${FE}1599`;
    expect(classifyPr({ head: "hotfix/side-menu", title: "Side menu", link }, [link])).toBe("hotfix");
  });

  it("files everything else, and items with no branch or title signal, as non-payroll", () => {
    expect(classifyPr({ title: "Site-wide single-term search (#1956)", link: `${FE}1956` })).toBe("other");
    expect(classifyPr({ base: "develop", head: "feature/x", title: "Banner" })).toBe("other");
    expect(classifyPr({ base: "payroll-v2" })).toBe("other");
    expect(classifyPr({ base: "mainline" })).toBe("other");
    expect(classifyPr({})).toBe("other");
  });

  it("ignores case and surrounding whitespace on branch names", () => {
    expect(classifyPr({ base: "  MAIN ", repo: "rows-backend" })).toBe("hotfix");
    expect(classifyPr({ base: "Release-9", repo: "rows-frontend" })).toBe("hotfix");
    expect(classifyPr({ head: " HotFix/abc" })).toBe("hotfix");
    expect(classifyPr({ base: " Payroll\t" })).toBe("payroll");
  });
});

describe("isReviewRequest", () => {
  const other = (author: string): PrRow => ({ origin: "others", item: { title: "T", author, who: "Your review requested", link: `${BE}1978` } });
  it("is true when someone other than the login authored the PR: the feed's author first, else the glance.others author", () => {
    expect(DEFAULT_LOGIN).toBe("zedatrix");
    expect(isReviewRequest(other("Zach"))).toBe(true);
    expect(isReviewRequest(other("zedatrix"))).toBe(false);
    expect(isReviewRequest(other("Zedatrix"))).toBe(false);
    expect(isReviewRequest(other(""))).toBe(false);
    expect(isReviewRequest({ ...other("Zach"), feed: feedPr(1978, { author: "zedatrix" }) })).toBe(false);
    expect(isReviewRequest({ ...other("zedatrix"), feed: feedPr(1978, { author: "zach" }) })).toBe(true);
    // glance.waiting items are Ethan's own unless the feed says otherwise.
    expect(isReviewRequest({ origin: "waiting", item: { title: "W", who: "QA", link: `${BE}1` } })).toBe(false);
    expect(isReviewRequest({ origin: "waiting", item: { title: "W", who: "QA", link: `${BE}1` }, feed: feedPr(1, { author: "zach" }) })).toBe(true);
    // Against the feed's login when given.
    expect(isReviewRequest(other("ethan"), "ethan")).toBe(false);
    expect(isReviewRequest(other("zedatrix"), "")).toBe(false);
  });
});

describe("sortPrRows", () => {
  const AT = "2026-11-26T15:04:00.000Z";
  const r = (n: number, extra: { hot?: boolean; created?: string; feed?: boolean } = {}): PrRow => ({
    origin: "waiting",
    item: { title: `#${n}`, who: "QA", link: `${BE}${n}`, ...(extra.hot ? { hot: true } : {}) },
    ...(extra.feed === false ? {} : { feed: feedPr(n, { created_at: extra.created ?? "" }) }),
  });
  const order = (rows: PrRow[], hot?: Board["hot"]) => sortPrRows(rows, hot).map((x) => x.item.title);

  it("puts HOT first, then the oldest created_at first, equal times by PR number, then undated rows in their order", () => {
    const rows = [
      r(5, { created: "2026-11-20T00:00:00Z" }),
      r(9, { feed: false }),
      r(4, { created: "2026-11-10T00:00:00Z" }),
      r(7, { created: "2026-11-20T00:00:00Z" }),
      r(3, { created: "2026-11-20T00:00:00Z" }),
      r(1, { feed: false }),
      r(8, { created: "2026-11-25T00:00:00Z", hot: true }),
      r(6, { created: "not a date" }),
      r(2, { hot: true, feed: false }),
    ];
    expect(order(rows)).toEqual(["#8", "#2", "#4", "#3", "#5", "#7", "#9", "#1", "#6"]);
  });

  it("lets HOT beat age, and an explicit unhot in board.hot take the HOT priority away", () => {
    const rows = [r(1, { created: "2026-01-01T00:00:00Z" }), r(2, { created: "2026-11-01T00:00:00Z", hot: true })];
    expect(order(rows)).toEqual(["#2", "#1"]);
    expect(order(rows, { [`${BE}2`]: { hot: false, by: "cli", at: AT } })).toEqual(["#1", "#2"]);
    expect(order(rows, { [`${BE}1`]: { hot: true, by: "ethan", at: AT }, [`${BE}2`]: { hot: false, by: "cli", at: AT } })).toEqual(["#1", "#2"]);
  });

  it("takes the PR number from the link when the row has no feed", () => {
    const rows = [r(20, { feed: false }), r(10, { feed: false })];
    // Both undated: kept in order.
    expect(order(rows)).toEqual(["#20", "#10"]);
  });
});

describe("prSections", () => {
  const w = (title: string, extra: Partial<WaitingItem> = {}): WaitingItem => ({ title, who: "Allen's review", link: `https://github.com/o/r/pull/${title}`, ...extra });
  const o = (title: string, who: string, extra: Partial<OtherPR> = {}): OtherPR => ({ title, author: "zedatrix", who, link: `https://github.com/o/r/pull/${title}`, ...extra });
  const titles = (s: Record<string, PrRow[]>) => Object.fromEntries(Object.entries(s).map(([k, rs]) => [k, rs.map((x) => x.item.title)]));

  it("labels the standalone PR panels and row origins", () => {
    expect(PR_SECTIONS.map((s) => [s.key, s.label])).toEqual([
      ["hotfix", "Hotfixes"],
      ["other", "Non-payroll PRs"],
      ["review_requests", "Review requests"],
      ["other_repos", "Other repos"],
    ]);
    expect(PR_ORIGIN_LABEL).toEqual({ waiting: "Waiting on others", others: "Others' PRs with you" });
  });

  it("files waiting and others together in file order, hot first in each section", () => {
    const glance: Board["glance"] = {
      waiting: [w("w1", { base: "payroll" }), w("w2"), w("w3", { base: "main", link: `${BE}3` }), w("w4", { base: "payroll", hot: true })],
      tickets: [],
      others: [o("o1", "Allen's fixes"), o("o2", "Your review requested", { base: "payroll" }), o("o3", "Your review requested"), o("o4", "Cally's fixes", { hot: true })],
    };
    const s = prSections(glance);
    const names = (k: keyof typeof s) => s[k].map((x) => `${x.origin}:${x.item.title}`);
    expect(names("hotfix")).toEqual(["waiting:w3"]);
    expect(names("payroll")).toEqual(["waiting:w4", "waiting:w1", "others:o2"]);
    expect(names("other")).toEqual(["others:o4", "waiting:w2", "others:o1", "others:o3"]);
    expect([s.review_requests, s.other_repos]).toEqual([[], []]);
  });

  it("sections a live glance snapshot (rows with no base or head) by title and link", () => {
    const testable = `${FE}1599`;
    const glance: Board["glance"] = {
      waiting: [
        { title: "Payroll BE-38b: payroll reminder notification (#2070)", who: "Allen's review", link: `${BE}2070` },
        { title: "Site-wide single-term search (#1956)", who: "Allen's review", link: `${FE}1956` },
        { title: "Side menu payroll link (#1599)", who: "Cally's review", link: testable },
        { title: "HotFix! fix login redirect", who: "Allen's review", link: `${FE}2001`, base: "master" },
        { title: "Redact payload fields", who: "Allen's review", link: `${ADA}7`, base: "main" },
      ],
      tickets: [],
      others: [
        { title: "Payroll FE-22a: submit this payroll (frontend #1769)", author: "zedatrix", who: "Allen's fixes", link: `${FE}1769` },
        { title: "Home today shift live attendance status (#1980)", author: "Cally", who: "Your review requested", link: `${BE}1980` },
        { title: "Seed tax tiers (#1800)", author: "zedatrix", who: "Your review requested", link: `${BE}1800`, base: "payroll", hot: true },
        { title: "Useful Slack log alerts (#1986)", author: "zedatrix", who: "Allen's fixes", link: `${BE}1986`, hot: true },
        { title: "Fix payroll rounding (#1234)", author: "zedatrix", who: "Cally's fixes", link: `${BE}1234` },
        { title: "CRM change (#57)", author: "zedatrix", who: "Allen's fixes", link: `${CRM}57`, base: "main" },
      ],
    };
    expect(titles(prSections(glance, [testable]))).toEqual({
      hotfix: ["HotFix! fix login redirect"],
      // HOT first, then file order (no feed, so no created_at).
      payroll: ["Seed tax tiers (#1800)", "Payroll BE-38b: payroll reminder notification (#2070)", "Side menu payroll link (#1599)", "Payroll FE-22a: submit this payroll (frontend #1769)"],
      // The HOT #1986 leads Non-payroll; a title that only mentions payroll stays here.
      other: ["Useful Slack log alerts (#1986)", "Site-wide single-term search (#1956)", "Fix payroll rounding (#1234)"],
      review_requests: ["Home today shift live attendance status (#1980)"],
      other_repos: ["Redact payload fields", "CRM change (#57)"],
    });
  });

  describe("review requests", () => {
    const zach = (extra: Partial<OtherPR> = {}): OtherPR => ({ title: "Home double shift later half flag", author: "Zach", who: "Your review requested", link: `${BE}1978`, ...extra });
    const sec = (others: OtherPR[], prs: PrFeedItem[] = [], waiting: WaitingItem[] = []) => titles(prSections({ waiting, tickets: [], others }, [], feedByLink({ prs })));

    it("files #1978 (rows-backend, Zach, base dev, in glance.others) under Review requests, whatever its base or repo", () => {
      const only = { hotfix: [], payroll: [], other: [], review_requests: ["Home double shift later half flag"], other_repos: [] };
      expect(sec([zach()], [feedPr(1978, { author: "zach", base: "dev" })])).toEqual(only);
      expect(sec([zach()], [feedPr(1978, { author: "zach", base: "payroll" })])).toEqual(only);
      expect(sec([zach()], [feedPr(1978, { author: "zach", base: "main" })])).toEqual(only);
      expect(sec([zach({ link: `${CRM}60` })])).toEqual(only);
      expect(sec([zach({ link: `${CRM}60`, base: "main" })], [feedPr(60, { link: `${CRM}60`, repo: "crm", author: "zach" })])).toEqual(only);
      // Unmatched, by the glance row's own author.
      expect(sec([zach()])).toEqual(only);
    });

    it("keeps zedatrix's PRs in his sections: crm under Other repos, rows-backend base main under Hotfixes", () => {
      expect(sec([], [feedPr(57, { link: `${CRM}57`, repo: "crm", base: "main" })], [{ title: "CRM", who: "QA", link: `${CRM}57` }]).other_repos).toEqual(["CRM"]);
      expect(sec([], [feedPr(2001, { base: "main" })], [{ title: "Hot", who: "QA", link: `${BE}2001` }]).hotfix).toEqual(["Hot"]);
    });

    it("keeps an unmatched glance.waiting row in his sections and sends an unmatched others row by Zach to Review requests", () => {
      const s = sec([zach()], [], [{ title: "Mine", who: "QA", link: `${BE}5` }]);
      expect([s.other, s.review_requests]).toEqual([["Mine"], ["Home double shift later half flag"]]);
    });

    it("lets the feed's author win over the glance row's own", () => {
      expect(sec([zach()], [feedPr(1978, { author: "zedatrix" })]).other).toEqual(["Home double shift later half flag"]);
      expect(sec([zach({ author: "zedatrix" })], [feedPr(1978, { author: "zach" })]).review_requests).toEqual(["Home double shift later half flag"]);
      expect(sec([], [feedPr(5, { author: "zach" })], [{ title: "W", who: "QA", link: `${BE}5` }]).review_requests).toEqual(["W"]);
    });

    it("orders Review requests HOT first, then oldest, equal times by PR number, undated last", () => {
      const row = (n: number, extra: Partial<OtherPR> = {}) => zach({ title: `#${n}`, link: `${BE}${n}`, ...extra });
      const s = sec(
        [row(40), row(30), row(20), row(10), row(50, { hot: true }), row(60, { link: `${CRM}60` })],
        [
          feedPr(30, { author: "zach", created_at: "2026-11-20T00:00:00Z" }),
          feedPr(20, { author: "zach", created_at: "2026-11-20T00:00:00Z" }),
          feedPr(10, { author: "zach", created_at: "2026-11-25T00:00:00Z" }),
          feedPr(50, { author: "zach", created_at: "2026-11-26T00:00:00Z" }),
          feedPr(60, { link: `${CRM}60`, repo: "crm", author: "zach", created_at: "2026-11-01T00:00:00Z" }),
        ],
      );
      expect(s.review_requests).toEqual(["#50", "#60", "#20", "#30", "#10", "#40"]);
    });
  });

  describe("with the GitHub feed", () => {
    const row = (title: string, n: number, extra: Partial<OtherPR> = {}): OtherPR => ({ title, author: "zedatrix", who: "Your review requested", link: `${BE}${n}`, ...extra });
    const sections = (others: OtherPR[], prs: PrFeedItem[], links: string[] = []) => titles(prSections({ waiting: [], tickets: [], others }, links, feedByLink({ prs })));
    const none = { hotfix: [], payroll: [], other: [], review_requests: [], other_repos: [] };

    it("puts involved and feed-only label hotfixes in Hotfixes exactly once", () => {
      const labels = [{ name: "Hotfix ⚠️", color: "ff0000" }];
      const inGlance = row("Review requested for label hotfix", 1, { author: "zach" });
      const prs = [
        feedPr(1, { author: "zach", involves: true, labels }),
        feedPr(2, { involves: false, labels }),
        feedPr(3, { involves: true, linear_hotfix: true }),
      ];
      expect(sections([inGlance, { ...inGlance, link: `${inGlance.link}/#review` }], prs)).toEqual({
        ...none, hotfix: [inGlance.title, "PR 2", "PR 3"],
      });
    });

    it("keeps HOT #1986 (base dev) in Non-payroll, first, with its HOT flag", () => {
      const s = prSections(
        { waiting: [], tickets: [], others: [row("Fix login (#1990)", 1990), row("Useful Slack log alerts (#1986)", 1986, { hot: true })] },
        [],
        feedByLink({ prs: [feedPr(1986, { base: "dev", title: "Useful Slack log alerts", created_at: "2026-11-25T00:00:00Z" }), feedPr(1990, { base: "dev", created_at: "2026-11-01T00:00:00Z" })] }),
      );
      expect(s.other.map((x) => x.item.title)).toEqual(["Useful Slack log alerts (#1986)", "Fix login (#1990)"]);
      expect(s.other[0].item.hot).toBe(true);
      expect(s.other[0].feed?.base).toBe("dev");
      expect([s.hotfix.length, s.payroll.length]).toEqual([0, 0]);
    });

    it("files by the feed's base: payroll base wins without the title prefix, a known dev base beats the Payroll title", () => {
      expect(
        sections(
          [row("Seed tax tiers (#2100)", 2100), row("Payroll BE-38b: reminder (#2070)", 2070), row("Payroll BE-40a: totals (#2071)", 2071)],
          [feedPr(2100, { base: "payroll" }), feedPr(2070, { base: "dev" })],
        ),
      ).toEqual({
        ...none,
        // #2071 is not in the feed, so its title still files it.
        payroll: ["Seed tax tiers (#2100)", "Payroll BE-40a: totals (#2071)"],
        other: ["Payroll BE-38b: reminder (#2070)"],
      });
    });

    it("counts sections from feed bases and repos, the row's own base and head winning over the feed's", () => {
      const s = sections(
        [row("A (#1)", 1), row("B (#2)", 2), row("C (#3)", 3, { base: "payroll" }), row("D (#4)", 4), row("E (#5)", 5), row("Payroll FE-1a: x (#6)", 6), row("F (#7)", 7)],
        [
          feedPr(1, { base: "main" }),
          feedPr(2, { base: "payroll", head: "hotfix/x" }),
          feedPr(3, { base: "dev" }),
          feedPr(4, { base: "payroll" }),
          feedPr(5, { base: "dev", head: "payroll/ROWS-1" }),
          feedPr(6, { base: "" }),
          feedPr(7, { base: "main", repo: "app-deployment-automation" }),
        ],
      );
      // #5: a known base beats the head payroll/ fallback; #6: a blank feed base is unknown, so the title files it.
      expect(s).toEqual({ ...none, hotfix: ["A (#1)", "B (#2)"], payroll: ["C (#3)", "D (#4)", "Payroll FE-1a: x (#6)"], other: ["E (#5)"], other_repos: ["F (#7)"] });
    });

    it("sorts Other repos like every section: HOT, then oldest first, then undated", () => {
      const crm = (title: string, n: number, extra: Partial<OtherPR> = {}) => row(title, n, { link: `${CRM}${n}`, ...extra });
      const s = sections(
        [crm("Undated (#1)", 1), crm("New (#2)", 2), crm("Old (#3)", 3), crm("Hot (#4)", 4, { hot: true })],
        [
          feedPr(2, { link: `${CRM}2`, repo: "crm", created_at: "2026-11-25T00:00:00Z" }),
          feedPr(3, { link: `${CRM}3`, repo: "crm", created_at: "2026-11-01T00:00:00Z" }),
          feedPr(4, { link: `${CRM}4`, repo: "crm", created_at: "2026-11-26T00:00:00Z" }),
        ],
      );
      expect(s.other_repos).toEqual(["Hot (#4)", "Old (#3)", "New (#2)", "Undated (#1)"]);
    });

    it("joins by link despite a trailing slash or #fragment, leaves unmatched rows alone, and adds no feed-only PRs", () => {
      const s = prSections(
        { waiting: [{ title: "W (#7)", who: "QA", link: `${BE}7/` }], tickets: [], others: [row("O (#8)", 8, { link: `${BE}8#discussion_r9` }), row("Plain (#9)", 9)] },
        [],
        feedByLink({ prs: [feedPr(7, { base: "payroll" }), feedPr(8), feedPr(99, { base: "payroll" })] }),
      );
      const all = [...s.payroll, ...PR_SECTIONS.flatMap((x) => s[x.key])];
      expect(all.map((x) => [x.item.title, x.feed?.number ?? null])).toEqual([
        ["W (#7)", 7],
        ["O (#8)", 8],
        ["Plain (#9)", null],
      ]);
      expect(all.find((x) => x.item.title === "Plain (#9)")).toEqual({ origin: "others", item: row("Plain (#9)", 9) });
    });

    it("lets the testable link fallback count only when no base is known", () => {
      expect(sections([row("Side menu (#10)", 10), row("Other (#11)", 11)], [feedPr(10, { base: "dev" })], [`${BE}10`, `${BE}11`])).toEqual({
        ...none,
        payroll: ["Other (#11)"],
        other: ["Side menu (#10)"],
      });
    });
  });

  it("names the repo of a row outside rows-backend and rows-frontend, from the feed or the link", () => {
    const item = (link: string): PrRow => ({ origin: "waiting", item: { title: "T", who: "QA", link } });
    expect(otherRepoOf(item(`${CRM}57`))).toBe("crm");
    expect(otherRepoOf(item(`${ADA}7`))).toBe("app-deployment-automation");
    expect(otherRepoOf(item(`${BE}1`))).toBe("");
    expect(otherRepoOf(item("https://github.com/o/r/pull/1"))).toBe("");
    expect(otherRepoOf({ ...item(`${BE}1`), feed: feedPr(1, { repo: "crm" }) })).toBe("crm");
  });

  it("works on a glance without others (older files)", () => {
    expect(prSections({ waiting: [w("a")], tickets: [] })).toEqual({ hotfix: [], payroll: [], other: [{ origin: "waiting", item: w("a") }], review_requests: [], other_repos: [] });
  });
});

describe("prSections closed links", () => {
  const row = (link: string, base = "dev") => ({ title: link, who: "review requested", link, base });
  const glance = { waiting: [row(`${FE}1525`), row(`${FE}1526`), row(`${CRM}57`, "main"), row(`${CRM}58`, "main")], tickets: [] } as Board["glance"];
  const counts = (closed: string[]) => {
    const s = prSections(glance, [], new Map(), undefined, DEFAULT_LOGIN, closed);
    return Object.fromEntries(Object.entries(s).map(([k, rows]) => [k, rows.map((r) => String(r.item.link).split("/pull/")[1])]));
  };

  it("drops a merged #1525 row from Non-payroll PRs and a closed row from Other repos, whatever its URL casing", () => {
    expect(counts([])).toMatchObject({ other: ["1525", "1526"], other_repos: ["57", "58"] });
    expect(counts([`${FE}1525`, `https://github.com/rowshr/crm/pull/57/`])).toMatchObject({ other: ["1526"], other_repos: ["58"] });
  });
});
