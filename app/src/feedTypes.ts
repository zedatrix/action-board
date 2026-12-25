import { hotfixTicketId, parseHotfixPrUrl, type HotfixRepo } from "./hotfixKeys.mjs";

// The PR feed the dev server fetches from GitHub (server/feed.ts) and serves at /__ab/feed and as the "feed" event
// on /__ab/events. Pure types and helpers only: the page imports this file too.

export type CiState = "passing" | "failing" | "pending" | "none";
type PrChecks = { passed: number; failed: number; pending: number };

export type Tier3Pr = {
  link: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  head_oid: string;
  head: string;
  updated_at: string;
  created_at: string;
  ci: CiState;
  checks: PrChecks;
  ticket?: Pick<PrTicket, "id" | "url">;
  requested: boolean;
  cally: "approved" | "changes_requested" | "stale" | "pending";
  cally_at?: string;
  cally_commit?: string;
  ethan: "needed" | "approved";
  otherHumanApprovalsAtHead?: number;
  otherHumanApproversAtHead?: string[];
};

// An unresolved review thread by its first comment, from a human.
export type PrThread = { author: string; path: string; body: string; url: string };

export const REVIEWER_STATES = ["CHANGES_REQUESTED", "APPROVED", "COMMENTED", "DISMISSED", "REQUESTED"] as const;

export type PrReviewer = {
  login: string;
  state: (typeof REVIEWER_STATES)[number];
  at: string;
  commit: string;
  on_head: boolean;
  requested: boolean;
};

export const isReviewerState = (state: unknown): state is PrReviewer["state"] =>
  REVIEWER_STATES.some((known) => known === state);

export type PrTicket = { id: string; url: string; title?: string };

export type HotfixTicketPr = {
  link: string;
  repo: HotfixRepo;
  number: number;
  title: string;
  base: string;
  head?: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  merged_at?: string;
};

export type HotfixTicket = {
  id: string;
  url: string;
  title: string;
  status: string;
  completed: boolean;
  prs: HotfixTicketPr[];
};

export type PrFeedItem = {
  link: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  // Opened by the signed-in gh user.
  mine: boolean;
  // False for a PR found only by the hotfix search or a pin lookup. Older cache files omit this.
  involves?: boolean;
  pinned_hotfix?: boolean;
  hotfix_label?: boolean;
  linear_hotfix?: boolean;
  merged_hotfix?: boolean;
  state?: "OPEN" | "MERGED" | "CLOSED";
  merged_at?: string;
  ticket?: PrTicket;
  // Not fetched any more (the page never showed it); older cache files may still carry it.
  draft?: boolean;
  base: string;
  head: string;
  head_oid: string;
  review_decision: string | null;
  reviewers: PrReviewer[];
  ci: CiState;
  checks: PrChecks;
  failing_checks: number;
  labels: { name: string; color: string }[];
  // GitHub's totalCommentsCount.
  comments: number;
  additions: number;
  deletions: number;
  // Not fetched any more (the page never showed it); older cache files may still carry it.
  files?: number;
  // Human open threads whose first comments were fetched.
  unresolved_count: number;
  // The feed could not inspect every thread, so there may be more open ones ("N+ open threads").
  unresolved_more: boolean;
  // Those human open threads, newest first, each by its first comment.
  unresolved: PrThread[];
  // When the PR was opened (ISO), for the oldest-first order in each PRs tab section; "" when unknown (older cache
  // files have none).
  created_at: string;
  updated_at: string;
};

// A PR looked up by number for a tracked project (the tracked hotfix project tab), with the branches it is checked against.
// ticket: the Linear ticket the PR belongs to, when the feed knows it; every auto-included hotfix PR has one.
export type TrackedPrRef = { repo: string; number: number; branches: string[]; ticket?: string };

export type TrackedPr = {
  link: string;
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  draft: boolean;
  base: string;
  merged_at?: string;
  review_decision: string | null;
  // The checked branches that contain the PR's merge commit; [] unless merged.
  on: string[];
  ticket?: string;
};

// A Linear ticket looked up by id for a tracked project. blocked_by: open tickets that block it. prs: attached PR links.
export type TrackedTicket = {
  id: string;
  url: string;
  title: string;
  status: string;
  status_type: string;
  assignee: string;
  priority: string;
  blocked_by: string[];
  prs: string[];
};

export type RateLimit = { cost: number; remaining: number; limit: number; resetAt: string; pages: number };

export type PrFeed = {
  // When the last run finished (ok or not); null before the first one.
  fetched_at: string | null;
  github: { ok: boolean; login: string | null; error: string | null; last_ok: string | null };
  rate_limit: RateLimit | null;
  prs: PrFeedItem[];
  tier3_reviews?: Tier3Pr[];
  tier3_error?: string;
  hotfix_tickets?: HotfixTicket[];
  // Merged or closed PRs that can still have stale rows in the board's glance: hotfix pins and, from a live lookup
  // each run, board rows the open-PR searches did not return. Every PR view drops these links.
  closed_hotfix_pins?: string[];
  linear?: { enabled: boolean; error?: string; ids?: number };
  tracked_prs?: TrackedPr[];
  tracked_tickets?: TrackedTicket[];
  tracked_error?: string;
};

export const THREAD_BODY_MAX = 400;

export const emptyFeed = (): PrFeed => ({
  fetched_at: null,
  github: { ok: false, login: null, error: null, last_ok: null },
  rate_limit: null,
  prs: [],
});

export const cut = (s: unknown, max: number): string => (typeof s === "string" ? s.slice(0, max) : "");

// Only GitHub links go on the page; anything else becomes "".
export const githubUrl = (u: unknown): string => (typeof u === "string" && u.startsWith("https://github.com/") ? u : "");

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function isPrTicket(v: unknown): v is PrTicket {
  return isObj(v) && typeof v.id === "string" && !!v.id.trim() &&
    typeof v.url === "string" && v.url.startsWith("https://linear.app/") &&
    !/[\s\\]/.test(v.url) && (v.title === undefined || typeof v.title === "string");
}

export function isHotfixPrState(state: unknown): state is HotfixTicketPr["state"] {
  return state === "OPEN" || state === "MERGED" || state === "CLOSED";
}

export function isHotfixTicket(v: unknown): v is HotfixTicket {
  if (!isObj(v) || !hotfixTicketId(v.id) || (v.url !== "" && !isPrTicket({ id: v.id, url: v.url })) ||
      typeof v.title !== "string" || typeof v.status !== "string" || typeof v.completed !== "boolean" ||
      !Array.isArray(v.prs)) return false;
  return v.prs.every((p) => {
    if (!isObj(p)) return false;
    const pr = parseHotfixPrUrl(p.link);
    return pr !== null && p.repo === pr.repo && p.number === pr.number &&
      typeof p.title === "string" && typeof p.base === "string" && isHotfixPrState(p.state) &&
      (p.head === undefined || typeof p.head === "string") &&
      (p.merged_at === undefined || typeof p.merged_at === "string");
  });
}

function isTier3Pr(v: unknown): v is Tier3Pr {
  if (!isObj(v) || !githubUrl(v.link) || !Number.isSafeInteger(v.number) || !isObj(v.checks)) return false;
  const { checks } = v;
  return ["repo", "title", "author", "head_oid", "head", "updated_at", "created_at"].every((key) => typeof v[key] === "string") &&
    [checks.passed, checks.failed, checks.pending].every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0) &&
    (v.ci === "passing" || v.ci === "failing" || v.ci === "pending" || v.ci === "none") &&
    (v.cally === "approved" || v.cally === "changes_requested" || v.cally === "stale" || v.cally === "pending") &&
    (v.ethan === "needed" || v.ethan === "approved") && typeof v.requested === "boolean" &&
    (v.cally_at === undefined || typeof v.cally_at === "string") &&
    (v.cally_commit === undefined || typeof v.cally_commit === "string") &&
    (v.otherHumanApprovalsAtHead === undefined ||
      (typeof v.otherHumanApprovalsAtHead === "number" && Number.isSafeInteger(v.otherHumanApprovalsAtHead) && v.otherHumanApprovalsAtHead >= 0)) &&
    (v.otherHumanApproversAtHead === undefined ||
      (Array.isArray(v.otherHumanApproversAtHead) && v.otherHumanApproversAtHead.every((login) => typeof login === "string"))) &&
    (v.ticket === undefined || isPrTicket(v.ticket));
}

const isStrings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string");

function isTrackedPr(v: unknown): v is TrackedPr {
  return isObj(v) && !!githubUrl(v.link) && Number.isSafeInteger(v.number) && isHotfixPrState(v.state) &&
    typeof v.draft === "boolean" && isStrings(v.on) && (v.merged_at === undefined || typeof v.merged_at === "string") &&
    (v.review_decision === null || typeof v.review_decision === "string") &&
    (v.ticket === undefined || typeof v.ticket === "string") &&
    ["repo", "title", "base"].every((key) => typeof v[key] === "string");
}

function isTrackedTicket(v: unknown): v is TrackedTicket {
  return isPrTicket(v) && isStrings((v as TrackedTicket).blocked_by) && isStrings((v as TrackedTicket).prs) &&
    ["title", "status", "status_type", "assignee", "priority"].every((key) => typeof (v as Record<string, unknown>)[key] === "string");
}

// Shape check for a feed from the server or the cache file.
export function isPrFeed(v: unknown): v is PrFeed {
  if (!isObj(v) || !isObj(v.github) || !Array.isArray(v.prs)) return false;
  if (v.fetched_at !== null && typeof v.fetched_at !== "string") return false;
  if (v.rate_limit !== null && !isObj(v.rate_limit)) return false;
  if (v.closed_hotfix_pins !== undefined &&
      (!Array.isArray(v.closed_hotfix_pins) || !v.closed_hotfix_pins.every((link) => typeof link === "string"))) return false;
  if (v.hotfix_tickets !== undefined &&
      (!Array.isArray(v.hotfix_tickets) || !v.hotfix_tickets.every(isHotfixTicket))) return false;
  if (v.tier3_reviews !== undefined &&
      (!Array.isArray(v.tier3_reviews) || !v.tier3_reviews.every(isTier3Pr))) return false;
  if (v.tier3_error !== undefined && typeof v.tier3_error !== "string") return false;
  if (v.tracked_prs !== undefined && (!Array.isArray(v.tracked_prs) || !v.tracked_prs.every(isTrackedPr))) return false;
  if (v.tracked_tickets !== undefined && (!Array.isArray(v.tracked_tickets) || !v.tracked_tickets.every(isTrackedTicket))) return false;
  if (v.tracked_error !== undefined && typeof v.tracked_error !== "string") return false;
  const linear = v.linear;
  if (linear !== undefined && (!isObj(linear) || typeof linear.enabled !== "boolean" ||
      (linear.error !== undefined && typeof linear.error !== "string") ||
      (linear.ids !== undefined && (typeof linear.ids !== "number" || !Number.isInteger(linear.ids) || linear.ids < 0)))) return false;
  return v.prs.every((p) => isObj(p) && typeof p.link === "string" && typeof p.number === "number" && typeof p.title === "string" &&
    (p.hotfix_label === undefined || typeof p.hotfix_label === "boolean") &&
    (p.linear_hotfix === undefined || typeof p.linear_hotfix === "boolean") &&
    (p.merged_hotfix === undefined || typeof p.merged_hotfix === "boolean") &&
    (p.state === undefined || p.state === "OPEN" || p.state === "MERGED" ||
      (p.state === "CLOSED" && p.merged_hotfix !== true && p.merged_at === undefined)) &&
    (p.merged_at === undefined || typeof p.merged_at === "string") &&
    (p.ticket === undefined || isPrTicket(p.ticket)));
}
