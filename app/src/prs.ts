import type { Board, HotMark, OtherPR, PrFields, WaitingItem } from "./data/types";
import { payrollTestable } from "./data/payroll-testable";
import type { PrFeedItem } from "./feedTypes";
import { isHotfixLabel } from "./hotfixLabels.mjs";
import { linkKey } from "./prFeed";

export { isHotfixLabel };

export const hasHotfixLabel = (labels?: readonly { name: unknown }[]): boolean =>
  labels?.some((label) => isHotfixLabel(label?.name)) ?? false;

// The PRs tab: PRs from glance.waiting and glance.others, plus hotfixes from the GitHub feed.
export type PrSection = "hotfix" | "payroll" | "other" | "review_requests" | "other_repos";
export type PrPanelSection = Exclude<PrSection, "payroll">;
export const PR_SECTIONS: { key: PrPanelSection; label: string }[] = [
  { key: "hotfix", label: "Hotfixes" },
  { key: "other", label: "Non-payroll PRs" },
  { key: "review_requests", label: "Review requests" },
  { key: "other_repos", label: "Other repos" },
];

// Where a row came from, shown as a small label on it.
export type PrOrigin = "waiting" | "others";
export const PR_ORIGIN_LABEL: Record<PrOrigin, string> = { waiting: "Waiting on others", others: "Others' PRs with you" };
// feed is the row's PR in the GitHub feed (joined by link), when there is one.
export type PrRow =
  | { origin: "waiting"; item: WaitingItem; feed?: PrFeedItem }
  | { origin: "others"; item: OtherPR; feed?: PrFeedItem }
  | { origin: "hotfix"; item: PrFields & { title: string; link: string; who?: never }; feed: PrFeedItem };

// Ethan's GitHub login, for when the feed has not said who is signed in (feed.github.login).
export const DEFAULT_LOGIN = "zedatrix";

const branch = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
const prLink = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\/+$/, "") : "");

// The Payroll tab's "Testable in the UI" PR links (payroll-testable.ts), read at call time so a reload of that file counts.
export const testablePayrollLinks = (): string[] => payrollTestable.items.map((i) => i.pr_url);

// The payroll title convention: "Payroll " then a ticket code like BE-38b, FE-22a or QA-01o.
export const PAYROLL_TITLE = /^\s*payroll\s+[a-z]{2,3}-\d/i;

// The repos whose trunk is dev, so a PR into main there is a hotfix. Every other repo's PRs go to Other repos.
export const MAIN_REPOS = ["rows-backend", "rows-frontend"];

// The PR's repo name, lower case: the feed's repo when given, else from a https://github.com/ROWSHR/<repo>/pull/ link.
export function repoOf(pr: { repo?: unknown; link?: unknown }): string {
  if (typeof pr.repo === "string" && pr.repo.trim()) return pr.repo.trim().toLowerCase();
  const m = typeof pr.link === "string" ? /github\.com\/ROWSHR\/([^/\s]+)\/pull\//i.exec(pr.link) : null;
  return m ? m[1].toLowerCase() : "";
}

// A repo outside MAIN_REPOS. An unknown repo ("") counts as one of MAIN_REPOS, so such rows file as they always did.
export const isOtherRepo = (repo: string) => repo !== "" && !MAIN_REPOS.includes(repo);

export function isHotfixBase(ref: unknown): boolean {
  const base = branch(ref);
  return base === "main" || base === "master" || base.startsWith("release-") || base.startsWith("hotfix") || base.startsWith("hot-fix");
}

export function isHotfixBranch(base: unknown, headRef: unknown): boolean {
  const head = branch(headRef);
  return isHotfixBase(base) || head.startsWith("hotfix/") || head.startsWith("hot-fix/");
}

type HotfixFields = Pick<PrFeedItem, "pinned_hotfix" | "hotfix_label" | "linear_hotfix"> & {
  labels?: readonly { name: unknown }[];
};

function isLabelHotfix(pr: HotfixFields & { repo?: unknown; link?: unknown }): boolean {
  return !isOtherRepo(repoOf(pr)) && (pr.hotfix_label === true || pr.linear_hotfix === true || hasHotfixLabel(pr.labels));
}

// Pins and label matches take precedence over the branch rules. Payroll uses the base when available, then falls
// back to the head, title prefix or testable links. prSections handles review requests and joins the GitHub feed.
export function classifyPr(
  pr: PrFields & HotfixFields & { title?: unknown; link?: unknown; repo?: unknown },
  payrollLinks: Iterable<string> = testablePayrollLinks(),
): Exclude<PrSection, "review_requests"> {
  if (pr.pinned_hotfix === true || isLabelHotfix(pr)) return "hotfix";
  if (isOtherRepo(repoOf(pr))) return "other_repos";
  if (isHotfixBranch(pr.base, pr.head)) return "hotfix";
  const base = branch(pr.base);
  const head = branch(pr.head);
  const title = typeof pr.title === "string" ? pr.title : "";
  if (base) return base === "payroll" ? "payroll" : "other";
  if (head.startsWith("payroll/") || PAYROLL_TITLE.test(title)) return "payroll";
  const link = prLink(pr.link);
  if (link) for (const l of payrollLinks) if (prLink(l) === link) return "payroll";
  return "other";
}

// Whether someone other than login authored the row's PR: the feed's author when the row is in the feed, else the
// glance.others item's own author. glance.waiting items are Ethan's own. Logins compare without case; a blank
// author counts as Ethan's.
export function isReviewRequest(r: PrRow, login: string = DEFAULT_LOGIN): boolean {
  const author = branch(r.feed?.author) || (r.origin === "others" ? branch(r.item.author) : "");
  return author !== "" && author !== branch(login || DEFAULT_LOGIN);
}

// The board's explicit HOT toggles (Board.hot), keyed by canonical PR URL.
export type HotMap = Board["hot"];

// A PR link the way the server keys the hot map: trimmed, without #fragment, ?query or trailing slashes (case kept,
// so it is what POST /__ab/hot expects).
export function canonicalPrUrl(link: unknown): string {
  return typeof link === "string" ? link.trim().replace(/#.*$/, "").replace(/\?.*$/, "").replace(/\/+$/, "") : "";
}

// The hot map's entry for link, matched by linkKey (canonical, any case); the last match wins.
export function hotMark(link: unknown, hot: HotMap): HotMark | undefined {
  const key = linkKey(link);
  let mark: HotMark | undefined;
  if (key && hot) for (const [k, m] of Object.entries(hot)) if (linkKey(k) === key && m && typeof m.hot === "boolean") mark = m;
  return mark;
}

// Whether a row is HOT: its hot map entry when it has one (so an explicit unhot wins over the glance's hot: true),
// else the glance item's own hot: true.
export function isHot(row: { item: PrFields & { link?: unknown } }, hot: HotMap): boolean {
  const mark = hotMark(row.item.link, hot);
  return mark ? mark.hot : row.item.hot === true;
}

// The row's PR number: the feed's, else from the link's /pull/<n>; Infinity when neither has one.
function prNumber(r: PrRow): number {
  if (r.feed && r.feed.number > 0) return r.feed.number;
  const m = typeof r.item.link === "string" ? /\/pull\/(\d+)/.exec(r.item.link) : null;
  return m ? Number(m[1]) : Infinity;
}

// The order inside every section: HOT first (isHot against hot), then rows with the feed's created_at, oldest first,
// equal times by PR number; rows with no (or an unreadable) created_at come last in their HOT group, in the order given.
export function sortPrRows(rows: PrRow[], hot: HotMap = undefined): PrRow[] {
  const keyed = rows.map((r, i) => {
    const t = Date.parse(r.feed?.created_at ?? "");
    return { r, i, hot: isHot(r, hot), t: Number.isNaN(t) ? null : t, n: prNumber(r) };
  });
  keyed.sort((a, b) => {
    if (a.hot !== b.hot) return a.hot ? -1 : 1;
    if (a.t === null || b.t === null) return a.t === b.t ? a.i - b.i : a.t === null ? 1 : -1;
    return a.t - b.t || (a.n === b.n ? a.i - b.i : a.n < b.n ? -1 : 1);
  });
  return keyed.map((k) => k.r);
}

// A row as classifyPr sees it: the board row's own base and head win; a missing or blank one comes from the feed, and
// so does the repo.
const blank = (v: unknown) => typeof v !== "string" || !v.trim();
export function withFeedBranches(r: PrRow): PrRow["item"] & HotfixFields & { repo?: string } {
  const { item, feed } = r;
  if (!feed) return item;
  return {
    ...item,
    repo: feed.repo,
    base: blank(item.base) ? feed.base : item.base,
    head: blank(item.head) ? feed.head : item.head,
    labels: feed.labels,
    pinned_hotfix: feed.pinned_hotfix,
    hotfix_label: feed.hotfix_label,
    linear_hotfix: feed.linear_hotfix,
  };
}

// The row's repo when it is outside MAIN_REPOS (shown as a label on the row), else "".
export const otherRepoOf = (r: PrRow): string => {
  const repo = repoOf(withFeedBranches(r));
  return isOtherRepo(repo) ? repo : "";
};

// Pins and label hotfixes take precedence over Review requests. Include supplemental hotfixes from the feed and
// sort each section against the board's HOT map.
export function prSections(
  glance: Board["glance"],
  payrollLinks: Iterable<string> = testablePayrollLinks(),
  byLink: ReadonlyMap<string, PrFeedItem> = new Map(),
  hot: HotMap = undefined,
  login: string = DEFAULT_LOGIN,
  closedPins: readonly string[] = [],
  ticketPrLinks: ReadonlySet<string> = new Set(),
): Record<PrSection, PrRow[]> {
  const links = [...payrollLinks];
  const closed = new Set(closedPins.map(linkKey));
  const join = (r: Exclude<PrRow, { origin: "hotfix" }>): PrRow => {
    const feed = byLink.get(linkKey(r.item.link));
    return feed ? { ...r, feed } : r;
  };
  const rows: PrRow[] = [
    ...glance.waiting.map((item) => join({ origin: "waiting", item })),
    ...(glance.others ?? []).map((item) => join({ origin: "others", item })),
  ];
  const out: Record<PrSection, PrRow[]> = { hotfix: [], payroll: [], other: [], review_requests: [], other_repos: [] };
  const listed = new Set<string>();
  for (const r of rows) {
    const key = linkKey(r.item.link);
    if (r.feed?.merged_hotfix || (r.feed?.state === "MERGED" || r.feed?.state === "CLOSED") || ticketPrLinks.has(key) || closed.has(key) || listed.has(key)) continue;
    const pr = withFeedBranches(r);
    const trackedHotfix = pr.pinned_hotfix || isLabelHotfix(pr);
    if (!trackedHotfix && r.feed?.involves === false) continue;
    const section = trackedHotfix || !isReviewRequest(r, login)
      ? classifyPr(pr, links)
      : "review_requests";
    out[section].push(r);
    if (key) listed.add(key);
  }
  for (const pr of byLink.values()) {
    const key = linkKey(pr.link);
    if (listed.has(key) || closed.has(key) || ticketPrLinks.has(key) || pr.merged_hotfix || pr.state === "MERGED" || pr.state === "CLOSED") continue;
    const mainRepo = MAIN_REPOS.includes(repoOf(pr));
    if (mainRepo && (pr.pinned_hotfix || isLabelHotfix(pr) ||
      (pr.involves === false && isHotfixBranch(pr.base, pr.head)))) {
      out.hotfix.push({ origin: "hotfix", item: pr, feed: pr });
      if (key) listed.add(key);
    }
  }
  for (const k of Object.keys(out) as PrSection[]) out[k] = sortPrRows(out[k], hot);
  return out;
}
