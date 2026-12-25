import type { PrFeed, PrFeedItem, RateLimit, Tier3Pr } from "../src/feedTypes";

export const isRepoQuery = (args: string[]) => args[3]?.includes('repository(owner: "ROWSHR", name: $repo)');

export const repoPage = (repository: object = { labels: { nodes: [] } }, rateLimit: Partial<RateLimit> = {}) =>
  JSON.stringify({ data: { repository, rateLimit: { cost: 1, remaining: 4000, ...rateLimit } } });

// A GitHub feed PR for tests: Ethan's (zedatrix) rows-backend #n into dev, with no created_at and nothing to show
// unless extra says so.
export const feedPr = (n: number, extra: Partial<PrFeedItem> = {}): PrFeedItem => ({
  link: `https://github.com/ROWSHR/rows-backend/pull/${n}`,
  repo: "rows-backend",
  number: n,
  title: `PR ${n}`,
  author: "zedatrix",
  mine: true,
  draft: false,
  base: "dev",
  head: `feature/${n}`,
  review_decision: null,
  head_oid: "",
  reviewers: [],
  ci: "none",
  checks: { passed: 0, failed: 0, pending: 0 },
  failing_checks: 0,
  labels: [],
  comments: 0,
  additions: 0,
  deletions: 0,
  files: 0,
  unresolved_count: 0,
  unresolved_more: false,
  unresolved: [],
  created_at: "",
  updated_at: "2026-11-26T15:00:00Z",
  ...extra,
});

export const feedOf = (prs: PrFeedItem[], extra: Partial<PrFeed> = {}): PrFeed => ({
  fetched_at: "2026-11-26T15:04:00Z",
  github: { ok: true, login: "zedatrix", error: null, last_ok: "2026-11-26T15:04:00Z" },
  rate_limit: null,
  prs,
  ...extra,
});

export const tier3Pr = (number: number, extra: Partial<Tier3Pr> = {}): Tier3Pr => ({
  link: `https://github.com/ROWSHR/rows-backend/pull/${number}`,
  repo: "rows-backend", number, title: `Tier 3 PR ${number}`, author: "ari",
  head: "feature/reconcile", head_oid: "6374877" + "1".repeat(33),
  created_at: "2026-11-26T15:00:00Z", updated_at: "2026-12-02T13:00:00Z",
  ci: "none", checks: { passed: 0, failed: 0, pending: 0 },
  requested: false, cally: "pending", ethan: "needed",
  otherHumanApprovalsAtHead: 0, otherHumanApproversAtHead: [], ...extra,
});
