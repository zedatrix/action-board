// The PR feed: every open ROWSHR pull request that involves the signed-in gh user (authored, assigned, mentioned,
// commented or asked to review), plus open and unreleased RowsOne hotfixes and tracked hotfix pins, fetched through `gh api graphql`.
// Paged searches, direct PR lookups and bounded batches for open thread comments per run. Served at /__ab/feed
// and as the "feed" event on /__ab/events.
//
// Modeled on feed.ts (normalizePr, checksOf, unresolvedOf, startFeedTimer) from Ari Bennett's agent-board,
// https://github.com/aribennett1/agent-board, MIT License, Copyright (c) 2026 Agent Board contributors.
// See THIRD_PARTY_NOTICES.md.
import { execFile } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import {
  THREAD_BODY_MAX,
  cut,
  emptyFeed,
  githubUrl,
  isPrFeed,
  isHotfixPrState,
  isPrTicket,
  isReviewerState,
  type CiState,
  type HotfixTicket,
  type HotfixTicketPr,
  type PrFeed,
  type PrFeedItem,
  type RateLimit,
  type PrReviewer,
  type Tier3Pr,
  type TrackedPr,
  type TrackedPrRef,
} from "../src/feedTypes";
import { MAIN_REPOS, hasHotfixLabel, isHotfixBase, isHotfixBranch, isHotfixLabel, repoOf } from "../src/prs";
import { parseHotfixPrUrl } from "../src/hotfixKeys.mjs";
import { linkKey, sortHotfixPrs } from "../src/prFeed";
import { isBotReviewer } from "../src/reviewAuthors";
import { classifyTier3, TIER3_LABEL } from "../src/tier3";
import { readHotfixPins, type HotfixPin } from "./hotfixPins.mjs";
import { HOTFIX_LOOKBACK_MS, fetchLinearHotfixTickets, linearHotfixIds, type LinearHotfixTicket } from "./linearHotfix.mjs";
import { fetchLinearIssues } from "./linearIssues.mjs";

export { NOT_HUMAN } from "../src/reviewAuthors";

type Json = Record<string, any>;

// Runs gh with these arguments and resolves with its stdout. Tests pass a fake.
export type Gh = (args: string[]) => Promise<string>;

export const FEED_INTERVAL_MS = 120_000;
export const PAGE_SIZE = 25;
export const MAX_PAGES = 8;
export const MAX_HEAD_SCAN_PAGES = 3;
const THREAD_BATCH_SIZE = 100;
const MAX_THREAD_BATCHES = 5;
export const LABELS = 100;
const LINEAR_IDS_PER_SEARCH = 5;
const MAX_LINEAR_SEARCHES = 10;
const MAX_ATTACHMENT_LOOKUPS = 40;
// Below this many GraphQL points left, runs wait for the rate limit's resetAt.
export const LOW_QUOTA = 500;
// Below this many (until resetAt), a run starts no sooner than SLOW_INTERVAL_MS after the last one ended.
export const SLOW_QUOTA = 1500;
export const SLOW_INTERVAL_MS = 6 * 60_000;
// Wait after the 1st, 2nd, ... failed run in a row; the last value repeats. A good run resets it.
export const BACKOFF_MS = [2, 4, 8, 16, 30].map((m) => m * 60_000);
// "involves" covers authored PRs too. @me is the viewer whose login the same request returns.
export const SEARCH_QUERY = "org:ROWSHR is:pr is:open archived:false involves:@me";
const MAIN_REPO_QUALIFIERS = MAIN_REPOS.map((repo) => `repo:ROWSHR/${repo}`);
const OPEN_PRS = "is:pr is:open archived:false";
export const HOTFIX_SEARCH_QUERY = `${MAIN_REPO_QUALIFIERS.join(" ")} ${OPEN_PRS} -base:dev -base:payroll`;
export const TIER3_SEARCH_QUERY = `${MAIN_REPO_QUALIFIERS.join(" ")} repo:ROWSHR/rows-admin ${OPEN_PRS} draft:false label:"${TIER3_LABEL}"`;
export const FEED_FILE = ".pr-feed.json";

// Only what normalizePr reads for the page. statusCheckRollup.contexts(first: 1) is only there for the per-state
// counts (check runs and status contexts); checksOf still reads contexts.nodes, as agent-board did, if a response
// carries nodes instead.
//
// Phase 1 counts 1 connection for search and 7 per PR (labels, reviewRequests, latestReviews,
// latestOpinionatedReviews, reviewThreads, commits and contexts). ceil((1 + 25 * 7) / 100) = 2 points.
// Phase 2 asks for one comments connection per open thread, about 2 points per batch of up to 100 IDs.
const PR_FIELDS = `
  state mergedAt
  number title url additions deletions reviewDecision createdAt updatedAt headRefName baseRefName headRefOid
  repository { name }
  author { login }
  labels(first: ${LABELS}) { nodes { name color } }
  reviewRequests(first: 10) { nodes { requestedReviewer { __typename ... on User { login } } } }
  latestReviews(first: 20) { nodes { author { login __typename } state submittedAt commit { oid } body } }
  latestOpinionatedReviews(first: 20) { nodes { author { login __typename } state submittedAt commit { oid } } }
  reviewThreads(last: 100) { totalCount nodes { id isResolved } }
  totalCommentsCount
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) {
    checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }
`;
export const PAGE_COST = Math.ceil((1 + PAGE_SIZE * 7) / 100);

export const GH_QUERY = `query($q: String!, $cursor: String, $searchType: SearchType!) {
  viewer { login }
  rateLimit { cost remaining limit resetAt }
  search(query: $q, type: $searchType, first: ${PAGE_SIZE}, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

const TIER3_QUERY = `query($q: String!, $cursor: String, $reviewer: String!) {
  rateLimit { cost remaining limit resetAt }
  search(query: $q, type: ISSUE, first: ${PAGE_SIZE}, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest {
      ${PR_FIELDS}
      isDraft
      latestOpinionatedReviews(first: 20) { nodes { body } }
      allReviews: reviews(last: 100) { nodes { state submittedAt body commit { oid } author { login __typename } } }
      ownReviews: reviews(last: 50, author: $reviewer) { nodes { state submittedAt body commit { oid } author { login } } }
    } }
  }
}`;

const PR_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  rateLimit { cost remaining limit resetAt }
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {${PR_FIELDS}}
  }
}`;

const REPO_QUERY = `query($repo: String!, $labels: Boolean!, $scanHeads: Boolean!, $cursor: String) {
  rateLimit { cost remaining limit resetAt }
  repository(owner: "ROWSHR", name: $repo) {
    isArchived
    labels(first: 100) @include(if: $labels) { nodes { name } }
    pullRequests(states: [OPEN, MERGED, CLOSED], first: 100, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) @include(if: $scanHeads) {
      nodes { number url headRefName updatedAt }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

// First line only, capped, and anything shaped like a GitHub token blanked: gh's stderr is never logged whole.
export const errText = (e: unknown) =>
  String(e instanceof Error ? e.message : e)
    .split("\n")[0]
    .replace(/\bgh[pousr]_[A-Za-z0-9_]+/g, "[token]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]+/g, "[token]")
    .slice(0, 200);

export const ghExec: Gh = (args) =>
  new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: "1", GH_PAGER: "cat" };
    delete env.LINEAR_API_KEY;
    execFile("gh", args, { env, timeout: 60_000, maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(errText(String(stderr || "").trim() || err.message)));
      resolve(stdout);
    });
  });

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED", "COMPLETED"]);
const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

// Check runs and status contexts on the PR's last commit, counted by outcome. Uses the per-state counts when the
// response has them, else the context nodes (CheckRun { status conclusion } / StatusContext { state }).
export function checksOf(pr: Json): { ci: CiState; checks: { passed: number; failed: number; pending: number } } {
  const roll = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  const checks = { passed: 0, failed: 0, pending: 0 };
  const tally = (state: unknown, n = 1) => {
    const s = String(state);
    if (PASSED.has(s)) checks.passed += n;
    else if (FAILED.has(s)) checks.failed += n;
    else checks.pending += n;
  };
  const ctx = roll?.contexts ?? {};
  if (Array.isArray(ctx.checkRunCountsByState) || Array.isArray(ctx.statusContextCountsByState)) {
    for (const c of [...(ctx.checkRunCountsByState ?? []), ...(ctx.statusContextCountsByState ?? [])]) tally(c?.state, Number(c?.count) || 0);
  } else {
    for (const n of ctx.nodes ?? []) {
      if (n?.__typename === "CheckRun") tally(n.status === "COMPLETED" ? n.conclusion ?? "COMPLETED" : "PENDING");
      else if (n?.__typename === "StatusContext") tally(n.state);
    }
  }
  const s = roll?.state;
  const ci: CiState = !roll ? "none" : checks.failed > 0 || s === "FAILURE" || s === "ERROR" ? "failing" : s === "SUCCESS" ? "passing" : "pending";
  return { ci, checks };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// Ethan's agent fleet. They post under human accounts (such as zedatrix), so their comments are known by signature.
export const FLEET = ["Six", "Starbuck", "Tyrol", "Cally", "Baltar", "Grok Bot"];
const NAME = String.raw`(?:${FLEET.map((n) => n.replace(/ /g, String.raw`\s+`)).join("|")})\b`;
const DASH = "(?:—|–|--)";
// A fleet-signed comment (trimmed): it starts with a name label ("[Cally]", "Cally:", "**Cally**", "— Six", "-- Six",
// "– Six"), or its last line is a signature ("— Six", "-- Six"). A name in the middle of a sentence is not a signature.
export const FLEET_SIGNED = new RegExp(
  String.raw`^(?:\[\s*${NAME}\s*\]|\*\*\s*${NAME}\s*:?\s*\*\*|${NAME}\s*:|${DASH}\s*${NAME})|(?:^|\n)[ \t]*${DASH}[ \t]*${NAME}[ \t]*$`,
  "i",
);

function isHuman(author: Json | null | undefined, body: unknown, viewer: string): boolean {
  const login = String(author?.login ?? "").toLowerCase();
  if (isBotReviewer(login, author?.__typename)) return false;
  return !login || login !== viewer.toLowerCase() || !FLEET_SIGNED.test(String(body ?? "").trim());
}

function openThreadIds(pr: Json): string[] {
  return (pr.reviewThreads?.nodes ?? []).filter((t: Json) => t?.isResolved === false).map((t: Json) => t.id);
}

// Both the scan of thread IDs and the lookup of their first comments can be incomplete.
function unresolvedOf(pr: Json, viewer: string, firstComments: ReadonlyMap<string, Json | undefined>) {
  const fetched = (pr.reviewThreads?.nodes ?? []).filter(Boolean);
  const ids = openThreadIds(pr);
  const open = ids
    .map((id) => firstComments.get(id))
    .filter((c): c is Json => !!c && isHuman(c.author, c.body, viewer))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return {
    count: open.length,
    more: num(pr.reviewThreads?.totalCount) > fetched.length || ids.some((id) => !firstComments.has(id)),
    list: open.map((c) => ({ author: c.author?.login ?? "unknown", path: cut(c.path, 500), body: cut(c.body, THREAD_BODY_MAX), url: githubUrl(c.url) })),
  };
}

function reviewersOf(pr: Json, viewer: string): PrReviewer[] {
  const reviewers = new Map<string, PrReviewer>();
  const prAuthor = String(pr.author?.login ?? "").toLowerCase();
  for (const request of pr.reviewRequests?.nodes ?? []) {
    const user = request?.requestedReviewer;
    if (user?.__typename !== "User" || !user.login || !isHuman(user, "", viewer)) continue;
    const key = user.login.toLowerCase();
    if (key === prAuthor) continue;
    reviewers.set(key, { login: user.login, state: "REQUESTED", at: "", commit: "", on_head: false, requested: true });
  }

  const latest: Json[] = (pr.latestReviews?.nodes ?? []).filter(Boolean);
  const opinionated: Json[] = (pr.latestOpinionatedReviews?.nodes ?? []).filter(Boolean);
  const record = (review: Json, body: unknown) => {
    const login = review.author?.login;
    if (!login || !isReviewerState(review.state) || review.state === "REQUESTED" || !isHuman(review.author, body, viewer)) return;
    const key = login.toLowerCase();
    if (key === prAuthor) return;
    const oid = review.commit?.oid ?? "";
    reviewers.set(key, {
      login,
      state: review.state,
      at: review.submittedAt ?? "",
      commit: oid.slice(0, 8),
      on_head: !!oid && oid === pr.headRefOid,
      requested: reviewers.get(key)?.requested === true,
    });
  };
  for (const review of latest) record(review, review.body);
  for (const review of opinionated) {
    // Phase 1 includes the body only in latestReviews. Use it when both entries describe the same review.
    const match = latest.find((r) => r.author?.login === review.author?.login && r.state === review.state &&
      r.submittedAt === review.submittedAt && r.commit?.oid === review.commit?.oid);
    record(review, match?.body);
  }
  return [...reviewers.values()];
}

export function normalizePr(pr: Json, login: string, firstComments: ReadonlyMap<string, Json | undefined> = new Map()): PrFeedItem {
  const { ci, checks } = checksOf(pr);
  const unresolved = unresolvedOf(pr, login, firstComments);
  const author = pr.author?.login ?? "unknown";
  const labels = (pr.labels?.nodes ?? []).filter(Boolean).map((l: Json) => ({ name: String(l.name ?? ""), color: String(l.color ?? "") }));
  return {
    link: githubUrl(pr.url),
    repo: pr.repository?.name ?? "",
    number: num(pr.number),
    title: cut(pr.title, 500),
    author,
    mine: !!login && author === login,
    base: pr.baseRefName ?? "",
    head: pr.headRefName ?? "",
    head_oid: pr.headRefOid ?? "",
    review_decision: pr.reviewDecision ?? null,
    reviewers: reviewersOf(pr, login),
    ci,
    checks,
    failing_checks: checks.failed,
    labels,
    ...(hasHotfixLabel(labels) ? { hotfix_label: true } : {}),
    comments: num(pr.totalCommentsCount),
    additions: num(pr.additions),
    deletions: num(pr.deletions),
    unresolved_count: unresolved.count,
    unresolved_more: unresolved.more,
    unresolved: unresolved.list,
    created_at: typeof pr.createdAt === "string" ? pr.createdAt : "",
    updated_at: pr.updatedAt ?? "",
  };
}

export type Page = { login: string; rateLimit: Omit<RateLimit, "pages">; hasNextPage: boolean; endCursor: string | null; nodes: (Json & { number: number })[] };

// One `gh api graphql` answer. GraphQL errors with no data throw their first message.
export function parsePage(stdout: string, rejectPartial = false): Page {
  const out = JSON.parse(stdout) as Json;
  const data = out?.data;
  if (!data?.search || (rejectPartial && out?.errors?.length)) {
    throw new Error(`GitHub GraphQL: ${errText(out?.errors?.[0]?.message ?? "no data")}`);
  }
  return {
    login: String(data.viewer?.login ?? ""),
    rateLimit: readRateLimit(data.rateLimit ?? {}),
    hasNextPage: !!data.search.pageInfo?.hasNextPage,
    endCursor: data.search.pageInfo?.endCursor ?? null,
    nodes: (data.search.nodes ?? []).filter((n: Json) => n && typeof n.number === "number"),
  };
}

function readRateLimit(rl: Json): Omit<RateLimit, "pages"> {
  return { cost: num(rl.cost), remaining: num(rl.remaining), limit: num(rl.limit), resetAt: String(rl.resetAt ?? "") };
}

export async function fetchTier3(gh: Gh, login: string): Promise<{ prs: Tier3Pr[]; rate_limit: RateLimit }> {
  const prs = new Map<string, Tier3Pr>();
  let cursor: string | null = null;
  let page: Page;
  let cost = 0;
  let pages = 0;
  do {
    const args = ["api", "graphql", "-f", `query=${TIER3_QUERY}`, "-f", `q=${TIER3_SEARCH_QUERY}`, "-f", `reviewer=${login}`];
    if (cursor) args.push("-f", `cursor=${cursor}`);
    page = parsePage(await gh(args), true);
    cost += page.rateLimit.cost;
    pages++;
    for (const node of page.nodes) {
      const pr = classifyTier3(node, login);
      if (pr) prs.set(linkKey(pr.link), { ...pr, ...checksOf(node) });
    }
    cursor = page.endCursor;
  } while (page.hasNextPage && cursor);
  return { prs: [...prs.values()], rate_limit: { ...page.rateLimit, cost, pages } };
}

async function fetchThreadBatch(gh: Gh, ids: string[]) {
  const query = `query {
    rateLimit { cost remaining limit resetAt }
    nodes(ids: ${JSON.stringify(ids)}) { ... on PullRequestReviewThread {
      id comments(first: 1) { nodes { author { login __typename } path body url createdAt } }
    } }
  }`;
  const out = JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`])) as Json;
  if (out.errors?.length || !Array.isArray(out.data?.nodes) || !out.data.rateLimit) {
    throw new Error(`GitHub GraphQL review threads: ${errText(out.errors?.[0]?.message ?? "no data")}`);
  }
  return { nodes: out.data.nodes as (Json | null)[], rateLimit: readRateLimit(out.data.rateLimit) };
}

async function fetchPrByNumber(gh: Gh, { owner, repo, number }: Pick<HotfixPin, "owner" | "repo" | "number">) {
  let stdout: string;
  try {
    stdout = await gh(["api", "graphql", "-f", `query=${PR_QUERY}`, "-f", `owner=${owner}`, "-f", `repo=${repo}`, "-F", `number=${number}`]);
  } catch (error) {
    // gh exits nonzero for GraphQL errors, including deleted or inaccessible repositories and missing PRs.
    if (/^(?:gh: )?Could not resolve to a (?:Repository|PullRequest)\b/i.test(errText(error))) return null;
    throw error;
  }
  const out = JSON.parse(stdout) as Json;
  if (out.errors?.length || !out.data?.rateLimit) {
    throw new Error(`GitHub GraphQL pull request: ${errText(out.errors?.[0]?.message ?? "no data")}`);
  }
  return { pr: out.data.repository?.pullRequest, rateLimit: readRateLimit(out.data.rateLimit) };
}

async function fetchRepo(gh: Gh, repo: string, scanHeads: boolean, cursor?: string) {
  const args = [
    "api", "graphql", "-f", `query=${REPO_QUERY}`, "-f", `repo=${repo}`,
    "-F", `labels=${!cursor}`, "-F", `scanHeads=${scanHeads}`,
  ];
  if (cursor) args.push("-f", `cursor=${cursor}`);
  const out = JSON.parse(await gh(args)) as Json;
  if (out.errors?.length || !out.data?.repository || !out.data.rateLimit) {
    throw new Error(`GitHub GraphQL hotfix discovery: ${errText(out.errors?.[0]?.message ?? "no data")}`);
  }
  return { repository: out.data.repository as Json, rateLimit: readRateLimit(out.data.rateLimit) };
}

function* mentionedLinearIds(text: unknown, ids: ReadonlySet<string>) {
  if (!ids.size || typeof text !== "string") return;
  for (const [match] of text.matchAll(/\b[a-z][a-z0-9]*-\d+\b/gi)) {
    const id = match.toUpperCase();
    if (ids.has(id)) yield id;
  }
}

const matchingLinearIds = (pr: Json, ids: ReadonlySet<string>) =>
  new Set([...mentionedLinearIds(pr.title, ids), ...mentionedLinearIds(pr.headRefName, ids)]);

const prKey = (url: unknown, number: number, repo = "") => `${linkKey(url).split("/pull/")[0] || repo}#${number}`;

// Fetch searches and pins before open thread comments. Use the last response's quota and sum the costs.
export async function fetchPrs(gh: Gh, pins: HotfixPin[] = [], options: {
  linearIds?: ReadonlySet<string>;
  linearTickets?: readonly LinearHotfixTicket[];
  now?: () => Date;
} = {}): Promise<{
  login: string;
  prs: PrFeedItem[];
  hotfix_tickets: HotfixTicket[];
  rate_limit: RateLimit;
  closed_hotfix_pins?: string[];
}> {
  const byPr = new Map<string, { pr: Json; involves: boolean; pinned?: true }>();
  const mergedPrs = new Map<string, Json>();
  const tickets = new Map(options.linearTickets?.map((ticket) => [ticket.id, ticket]));
  const linearIds = new Set(
    [...linearHotfixIds(options.linearTickets ?? []), ...(options.linearIds ?? [])]
      .filter((id) => /^[a-z][a-z0-9]*-\d+$/i.test(id)).map((id) => id.toUpperCase()),
  );
  const groups = new Map<string, HotfixTicket>();
  const attachmentIds = new Map<string, Set<string>>();
  for (const { id, url, title, status, completed, prUrls } of tickets.values()) {
    groups.set(id, { id, url: isPrTicket({ id, url }) ? url : "", title, status, completed, prs: [] });
    for (const link of prUrls) {
      const attachment = parseHotfixPrUrl(link);
      if (!attachment) continue;
      const ids = attachmentIds.get(attachment.url) ?? new Set<string>();
      ids.add(id);
      attachmentIds.set(attachment.url, ids);
    }
  }
  const ticketPrs = new Map<string, Json>();
  function collectTicketPr(pr: Json | undefined) {
    if (!groups.size || !pr || !isHotfixPrState(pr.state)) return;
    const link = parseHotfixPrUrl(pr.url);
    if (link) ticketPrs.set(link.url, pr);
  }

  const scanHeads = linearIds.size > 0;
  const headCutoff = (options.now?.() ?? new Date()).getTime() - HOTFIX_LOOKBACK_MS;
  const involved = new Set<string>();
  const closedPins: string[] = [];
  let totalPages = 0;
  let cost = 0;
  function addOpen(pr: Json, key: string) {
    if (pr.state === "MERGED" || pr.state === "CLOSED" || byPr.has(key)) return;
    byPr.set(key, { pr, involves: involved.has(key) });
  }

  async function search(query: string, { visit, maxPages = Infinity, advanced = false }: {
    visit: (pr: Json, repo: string, key: string) => void;
    maxPages?: number;
    advanced?: boolean;
  }): Promise<Page> {
    let cursor: string | null = null;
    let pages = 0;
    let last: Page;
    do {
      const searchType = advanced ? "ISSUE_ADVANCED" : "ISSUE";
      const args = ["api", "graphql", "-f", `query=${GH_QUERY}`, "-f", `q=${query}`, "-f", `searchType=${searchType}`];
      if (cursor) args.push("-f", `cursor=${cursor}`);
      last = parsePage(await gh(args));
      if (!last.login) throw new Error("gh is not signed in");
      pages++;
      totalPages++;
      cost += last.rateLimit.cost;
      for (const pr of last.nodes) {
        const repo = repoOf({ repo: pr.repository?.name, link: pr.url });
        const key = prKey(pr.url, pr.number, repo);
        collectTicketPr(pr);
        visit(pr, repo, key);
      }
      cursor = last.endCursor;
    } while (last.hasNextPage && cursor && pages < maxPages);
    return last;
  }
  const { login } = await search(SEARCH_QUERY, {
    maxPages: MAX_PAGES,
    visit: (pr, _repo, key) => {
      involved.add(key);
      addOpen(pr, key);
    },
  });
  const hotfixes = await search(HOTFIX_SEARCH_QUERY, {
    visit: (pr, repo, key) => {
      if (MAIN_REPOS.includes(repo) && isHotfixBranch(pr.baseRefName, pr.headRefName)) addOpen(pr, key);
    },
  });
  let rateLimit = hotfixes.rateLimit;
  const headMatches: { repo: string; pr: Json }[] = [];
  for (const repo of MAIN_REPOS) {
    let cursor: string | undefined;
    for (let page = 0; page < MAX_HEAD_SCAN_PAGES; page++) {
      const result = await fetchRepo(gh, repo, scanHeads, cursor);
      rateLimit = result.rateLimit;
      cost += rateLimit.cost;
      if (result.repository.isArchived) break;
      const names = new Set<string>();
      for (const label of result.repository.labels?.nodes ?? []) {
        if (isHotfixLabel(label?.name)) names.add(label.name);
      }
      for (const name of names) {
        const page = await search(`repo:ROWSHR/${repo} ${OPEN_PRS} label:${JSON.stringify(name)}`, {
          visit: (pr, foundRepo, key) => {
            if (foundRepo === repo) addOpen(pr, key);
          },
        });
        rateLimit = page.rateLimit;
      }
      // GitHub's issue text search indexes titles, bodies and comments. Scan recent heads for branch-only IDs.
      if (!scanHeads) break;
      const heads = result.repository.pullRequests;
      const nodes: (Json | null)[] = heads?.nodes ?? [];
      for (const pr of nodes) {
        if (pr && !mentionedLinearIds(pr.headRefName, linearIds).next().done) headMatches.push({ repo, pr });
      }
      if (nodes.some((pr) => Date.parse(pr?.updatedAt) < headCutoff)) break;
      const next = heads?.pageInfo?.hasNextPage ? heads.pageInfo.endCursor : undefined;
      if (typeof next !== "string" || !next || next === cursor) break;
      cursor = next;
    }
  }
  const searchIds = [...linearIds].slice(0, LINEAR_IDS_PER_SEARCH * MAX_LINEAR_SEARCHES);
  const latestRelease = new Map<string, number>();
  const releasedIds = new Set<string>();
  for (const repo of MAIN_REPOS) {
    if (!searchIds.length) break;
    for (let i = 0; i < searchIds.length; i += LINEAR_IDS_PER_SEARCH) {
      const batch = new Set(searchIds.slice(i, i + LINEAR_IDS_PER_SEARCH));
      const page = await search(`repo:ROWSHR/${repo} is:pr (${[...batch].join(" OR ")})`, {
        visit: (pr, foundRepo, key) => {
          if (foundRepo !== repo || !matchingLinearIds(pr, batch).size) return;
          if (pr.state === "MERGED") mergedPrs.set(key, pr);
          if (pr.state === "MERGED" || pr.state === "CLOSED") byPr.delete(key);
          else addOpen(pr, key);
        },
        advanced: true,
      });
      rateLimit = page.rateLimit;
    }
    for (const base of ["master", "main"]) {
      const page = await search(`repo:ROWSHR/${repo} is:pr base:${base} sort:created-desc`, {
        maxPages: 1,
        visit: (pr, foundRepo) => {
          if (foundRepo !== repo || pr.baseRefName !== base || (pr.state !== "OPEN" && pr.state !== "MERGED")) return;
          for (const id of matchingLinearIds(pr, linearIds)) releasedIds.add(id);
          if (!pr.headRefName?.startsWith("release-")) return;
          const createdAt = Date.parse(pr.createdAt);
          if (createdAt > (latestRelease.get(repo) ?? -Infinity)) latestRelease.set(repo, createdAt);
        },
      });
      rateLimit = page.rateLimit;
    }
  }
  for (const { repo, pr } of headMatches) {
    const key = prKey(pr.url, pr.number);
    const known = ticketPrs.get(linkKey(pr.url));
    if (byPr.has(key) || mergedPrs.has(key) || known?.state === "CLOSED") continue;
    const result = await fetchPrByNumber(gh, { owner: "ROWSHR", repo, number: pr.number });
    if (!result) continue;
    rateLimit = result.rateLimit;
    cost += rateLimit.cost;
    collectTicketPr(result.pr);
    if (result.pr?.state === "OPEN" && matchingLinearIds(result.pr, linearIds).size) {
      addOpen(result.pr, prKey(result.pr.url, result.pr.number));
    } else if (result.pr?.state === "MERGED") {
      mergedPrs.set(prKey(result.pr.url, result.pr.number), result.pr);
    }
  }
  for (const pin of pins) {
    const result = await fetchPrByNumber(gh, pin);
    if (result) {
      rateLimit = result.rateLimit;
      cost += rateLimit.cost;
    }
    const key = prKey(pin.url, pin.number);
    const pr = result?.pr;
    collectTicketPr(pr);
    if (pr?.state === "OPEN") {
      const canonicalKey = prKey(pr.url, pr.number);
      const involves = byPr.get(canonicalKey)?.involves || byPr.get(key)?.involves || false;
      if (key !== canonicalKey) byPr.delete(key);
      mergedPrs.delete(key);
      mergedPrs.delete(canonicalKey);
      byPr.set(canonicalKey, { pr, involves, pinned: true });
    } else {
      byPr.delete(key);
      if (pr?.state === "CLOSED" || pr?.state === "MERGED") {
        const canonicalKey = prKey(pr.url, pr.number);
        byPr.delete(canonicalKey);
        mergedPrs.delete(key);
        if (pr.state === "MERGED") mergedPrs.set(canonicalKey, pr);
        else mergedPrs.delete(canonicalKey);
        closedPins.push(pin.url);
        if (githubUrl(pr.url) && linkKey(pr.url) !== linkKey(pin.url)) closedPins.push(pr.url);
      }
    }
  }
  let attachmentLookups = 0;
  for (const url of attachmentIds.keys()) {
    if (ticketPrs.has(url)) continue;
    if (attachmentLookups === MAX_ATTACHMENT_LOOKUPS) break;
    const attachment = parseHotfixPrUrl(url)!;
    attachmentLookups++;
    const result = await fetchPrByNumber(gh, { owner: "ROWSHR", repo: attachment.repo, number: attachment.number });
    if (!result) continue;
    rateLimit = result.rateLimit;
    cost += rateLimit.cost;
    if (linkKey(result.pr?.url) === url) collectTicketPr(result.pr);
  }
  for (const [url, pr] of ticketPrs) {
    const { repo, number } = parseHotfixPrUrl(url)!;
    const ids = matchingLinearIds(pr, linearIds);
    for (const id of attachmentIds.get(url) ?? []) ids.add(id);
    const item: HotfixTicketPr = {
      link: pr.url, repo, number, title: cut(pr.title, 300), base: cut(pr.baseRefName, 200),
      ...(typeof pr.headRefName === "string" ? { head: pr.headRefName } : {}),
      state: pr.state,
      ...(pr.state === "MERGED" && typeof pr.mergedAt === "string" ? { merged_at: pr.mergedAt } : {}),
    };
    for (const id of ids) groups.get(id)?.prs.push(item);
  }
  for (const ticket of groups.values()) ticket.prs.sort(sortHotfixPrs);

  for (const pr of [...mergedPrs.values(), ...[...byPr.values()].map(({ pr }) => pr)]) {
    if (isHotfixBase(pr.baseRefName) && MAIN_REPOS.includes(repoOf({ repo: pr.repository?.name, link: pr.url }))) {
      for (const id of matchingLinearIds(pr, linearIds)) releasedIds.add(id);
    }
  }
  const ticketOf = (id: string | undefined) => {
    const ticket = id && tickets.get(id);
    if (!ticket || !isPrTicket(ticket)) return undefined;
    return { id: ticket.id, url: ticket.url, title: ticket.title };
  };
  const mergedHotfixes: PrFeedItem[] = [];
  for (const [key, pr] of mergedPrs) {
    const repo = repoOf({ repo: pr.repository?.name, link: pr.url });
    if (!MAIN_REPOS.includes(repo) || isHotfixBase(pr.baseRefName)) continue;
    const mergedAt = Date.parse(pr.mergedAt);
    if (!Number.isFinite(mergedAt) || (latestRelease.get(repo) ?? -Infinity) > mergedAt) continue;
    const id = [...matchingLinearIds(pr, linearIds)].find((id) => !releasedIds.has(id));
    if (!id) continue;
    const ticket = ticketOf(id);
    byPr.delete(key);
    mergedHotfixes.push({
      ...normalizePr(pr, login), involves: involved.has(key), linear_hotfix: true, merged_hotfix: true,
      state: "MERGED", merged_at: pr.mergedAt, ...(ticket ? { ticket } : {}),
    });
  }
  const nodes = [...byPr.values()];
  const ids = [...new Set(nodes.flatMap(({ pr }) => openThreadIds(pr)))]
    .filter((id) => typeof id === "string" && /^[A-Za-z0-9_=-]+$/.test(id))
    .slice(0, THREAD_BATCH_SIZE * MAX_THREAD_BATCHES);
  const firstComments = new Map<string, Json | undefined>();
  for (let i = 0; i < ids.length; i += THREAD_BATCH_SIZE) {
    const batch = await fetchThreadBatch(gh, ids.slice(i, i + THREAD_BATCH_SIZE));
    rateLimit = batch.rateLimit;
    cost += rateLimit.cost;
    for (const thread of batch.nodes) {
      if (thread?.comments) firstComments.set(thread.id, thread.comments.nodes?.[0]);
    }
  }
  const prs = nodes.map(({ pr, involves, pinned }): PrFeedItem => {
    const ids = [...matchingLinearIds(pr, linearIds)];
    const ticket = ids.map(ticketOf).find(Boolean);
    return {
      ...normalizePr(pr, login, firstComments), involves, ...(pinned ? { pinned_hotfix: true } : {}),
      ...(pr.state === "OPEN" ? { state: "OPEN" } : {}),
      ...(ids.length ? { linear_hotfix: true } : {}), ...(ticket ? { ticket } : {}),
    };
  })
    .concat(mergedHotfixes)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    login, prs, hotfix_tickets: [...groups.values()], rate_limit: { ...rateLimit, cost, pages: totalPages },
    ...(closedPins.length ? { closed_hotfix_pins: closedPins } : {}),
  };
}

const TRACKED_PR_FIELDS = `number url title state isDraft baseRefName mergedAt reviewDecision mergeCommit { oid } repository { name }
  latestOpinionatedReviews(first: 20) { nodes { state } }`;
// Repos without required reviews have no reviewDecision (rows-backend), so fall back to the latest reviews.
const reviewOf = (pr: Json): string | null => {
  const states = (pr.latestOpinionatedReviews?.nodes ?? []).map((r: Json) => r?.state);
  return pr.reviewDecision ?? (states.includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED" : states.includes("APPROVED") ? "APPROVED" : null);
};
// ponytail: a commit a branch contains stays contained, so a yes is kept for the server's life and never asked again.
const contained = new Set<string>();

// True when branch contains commit oid: GitHub's compare branch...oid is "behind" or "identical". A missing branch is no.
async function branchContains(gh: Gh, repo: string, branch: string, oid: string): Promise<boolean> {
  const key = `${repo}@${branch}@${oid}`;
  if (contained.has(key)) return true;
  let status: string;
  try {
    status = (await gh(["api", `repos/ROWSHR/${repo}/compare/${encodeURIComponent(branch)}...${oid}`, "--jq", ".status"])).trim();
  } catch (error) {
    if (/Not Found|HTTP 404/i.test(errText(error))) return false;
    throw error;
  }
  const yes = status === "behind" || status === "identical";
  if (yes) contained.add(key);
  return yes;
}

export type Tracked = { prs: readonly TrackedPrRef[]; tickets: readonly string[]; hotfixTickets?: readonly string[] };

// This run's refs for a tracked project: its listed PRs, each with its Linear ticket when the feed knows it (hotfix
// ticket groups and PR tickets), plus every hotfix-labeled PR in the feed that mentions (matchingLinearIds) or is
// attached to one of its hotfixTickets or a listed PR's ticket. An auto-included PR stays once found, since the
// open-PR searches drop it when it merges.
export function trackedRefs(tracked: Tracked, g: Pick<PrFeed, "prs" | "hotfix_tickets">, prev: readonly TrackedPr[] = []): TrackedPrRef[] {
  const key = (repo: string, number: number) => `${repo}#${number}`;
  const ticketOf = new Map(g.prs.flatMap((pr) => (pr.ticket ? [[key(pr.repo, pr.number), pr.ticket.id] as const] : [])));
  for (const t of g.hotfix_tickets ?? []) {
    for (const pr of t.prs) if (!ticketOf.has(key(pr.repo, pr.number))) ticketOf.set(key(pr.repo, pr.number), t.id);
  }
  const prevTicket = new Map(prev.map((row) => [key(row.repo, row.number), row.ticket]));
  const listed = tracked.prs.map((ref) => {
    const ticket = ticketOf.get(key(ref.repo, ref.number)) ?? prevTicket.get(key(ref.repo, ref.number));
    return ticket ? { ...ref, ticket } : ref;
  });
  const ids = new Set([...(tracked.hotfixTickets ?? []), ...listed.flatMap((ref) => ref.ticket ?? [])]);
  const refs = new Map(listed.map((ref) => [key(ref.repo, ref.number), ref]));
  const add = (repo: string, number: number, ticket?: string) => {
    // ponytail: an auto PR is checked against the branches of a listed PR in its repo; a repo with none is skipped.
    const branches = listed.find((ref) => ref.repo === repo)?.branches;
    if (ticket && ids.has(ticket) && branches && !refs.has(key(repo, number))) refs.set(key(repo, number), { repo, number, branches, ticket });
  };
  for (const row of prev) add(row.repo, row.number, row.ticket);
  for (const pr of g.prs) {
    if (pr.hotfix_label) add(pr.repo, pr.number, matchingLinearIds({ title: pr.title, headRefName: pr.head }, ids).values().next().value ?? ticketOf.get(key(pr.repo, pr.number)));
  }
  return [...refs.values()];
}

// The tracked PRs of a project tab (the tracked hotfix project tab), in one aliased query, each with the checked branches
// that contain its merge commit.
export async function fetchTrackedPrs(gh: Gh, refs: readonly TrackedPrRef[]): Promise<TrackedPr[]> {
  if (!refs.length) return [];
  const fields = refs.map(({ repo, number }, i) =>
    `p${i}: repository(owner: "ROWSHR", name: ${JSON.stringify(repo)}) { pullRequest(number: ${Math.trunc(number)}) { ${TRACKED_PR_FIELDS} } }`);
  const out = JSON.parse(await gh(["api", "graphql", "-f", `query=query { ${fields.join("\n")} }`])) as Json;
  if (out.errors?.length || !out.data) throw new Error(`GitHub GraphQL tracked PRs: ${errText(out.errors?.[0]?.message ?? "no data")}`);
  const prs: TrackedPr[] = [];
  for (const [i, ref] of refs.entries()) {
    const pr = out.data[`p${i}`]?.pullRequest;
    if (!pr || !isHotfixPrState(pr.state) || !githubUrl(pr.url)) continue;
    const oid = pr.mergeCommit?.oid;
    const on: string[] = [];
    if (pr.state === "MERGED" && typeof oid === "string") {
      for (const branch of ref.branches) {
        if (branch === pr.baseRefName || await branchContains(gh, ref.repo, branch, oid)) on.push(branch);
      }
    }
    prs.push({
      link: githubUrl(pr.url), repo: pr.repository?.name ?? ref.repo, number: num(pr.number), title: cut(pr.title, 300),
      state: pr.state, draft: pr.isDraft === true, base: cut(pr.baseRefName, 200),
      ...(pr.state === "MERGED" && typeof pr.mergedAt === "string" ? { merged_at: pr.mergedAt } : {}),
      review_decision: reviewOf(pr), on, ...(ref.ticket ? { ticket: ref.ticket } : {}),
    });
  }
  return prs;
}

const MAX_BOARD_LOOKUPS = 40;

// Merged and closed PRs drop out of the open-PR searches, so a board row whose PR the run did not return gets no
// state from it. Look each such row up live and return the links of the merged or closed ones. A row already known
// closed (prevClosed) is final: no lookup, no quota. A rate-limit error stops the lookups for this run; the rows
// not looked up keep their last known answer.
export async function fetchClosedBoardLinks(
  gh: Gh, links: readonly string[], inFeed: ReadonlySet<string>, prevClosed: readonly string[] = [], log: (line: string) => void = () => {},
): Promise<string[]> {
  const was = new Set(prevClosed.map(linkKey));
  const closed = new Map<string, string>();
  const seen = new Set<string>();
  let lookups = 0, limited = false;
  for (const link of links) {
    const key = linkKey(link);
    const ref = parseHotfixPrUrl(link);
    if (!ref || inFeed.has(key) || seen.has(key)) continue;
    seen.add(key);
    if (was.has(key)) { closed.set(key, link); continue; }
    if (limited || lookups === MAX_BOARD_LOOKUPS) continue;
    lookups++;
    try {
      const state = (await fetchPrByNumber(gh, { owner: "ROWSHR", repo: ref.repo, number: ref.number }))?.pr?.state;
      if (state === "MERGED" || state === "CLOSED") closed.set(key, link);
    } catch (e) {
      log(`pr-feed: board PR ${key}: ${errText(e)}`);
      limited = /rate limit/i.test(errText(e));
    }
  }
  return [...closed.values()];
}

export type FeedSnapshot = { feed: PrFeed; json: string };
export type TickResult = "ok" | "error" | "busy" | "backoff" | "quota" | "slow";
// POST /__ab/feed/refresh's answer: a run started now, or why not.
export type RefreshResult = { started: true } | { started: false; reason: "in-flight" | "debounced" | "quota" | "off" };
// A refresh starts no run sooner than this after the last run started.
export const REFRESH_MIN_MS = 60_000;

// What the last rate limit says about a run at time t: wait for resetAt ("quota", under LOW_QUOTA), wait for
// SLOW_INTERVAL_MS after the last run ("slow", under SLOW_QUOTA), or null to run. Past resetAt the quota is full again.
export function quotaWait(feed: PrFeed, t: number): { why: "quota" | "slow"; until: number } | null {
  const rl = feed.rate_limit;
  const reset = rl ? Date.parse(rl.resetAt) : NaN;
  if (!rl || !(t < reset)) return null;
  if (rl.remaining < LOW_QUOTA) return { why: "quota", until: reset };
  const next = Date.parse(feed.fetched_at ?? "") + SLOW_INTERVAL_MS;
  if (rl.remaining < SLOW_QUOTA && t < next) return { why: "slow", until: next };
  return null;
}

export type FeedDeps = {
  gh?: Gh;
  linearFetch?: typeof fetch;
  linearApiKey?: () => string | undefined;
  now?: () => Date;
  log?: (line: string) => void;
  // Where the last good feed is kept between server runs (read at start, written after each good run); null: none.
  cacheFile?: string | null;
  pinsFile?: string;
  // The PR links of the board's rows, read each run so every row is checked against live PR state.
  boardLinks?: () => readonly string[];
  // PRs and Linear tickets a project tab tracks by number and id (src/brachie.ts), looked up every run.
  tracked?: Tracked;
};

export type PrFeedSource = {
  current(): FeedSnapshot;
  subscribe(fn: (snap: FeedSnapshot) => void): () => void;
  // One run, unless one is in flight, a backoff is running, or quotaWait says to wait.
  tick(): Promise<TickResult>;
  // First run now, then every everyMs, or later when a backoff or quotaWait ends later.
  start(everyMs?: number): void;
  // A run now, out of turn (the timer restarts after it), unless the feed is not started ("off"), a run is in flight,
  // the last run started under REFRESH_MIN_MS ago ("debounced"), or a backoff or quotaWait says to wait ("quota").
  // Does not wait for the run; subscribers get its result.
  refresh(): RefreshResult;
  close(): void;
};

export function loadFeedFile(file: string): PrFeed | null {
  try {
    const v = JSON.parse(readFileSync(file, "utf8"));
    return isPrFeed(v) ? v : null;
  } catch {
    return null;
  }
}

function saveFeedFile(file: string, feed: PrFeed) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(feed));
  renameSync(tmp, file);
}

// The feed in memory (the source of truth), seeded from the cache file so the page has data right away. A failed
// run keeps the last good prs, sets github.error and backs off; the timer never overlaps runs.
export function createPrFeed(deps: FeedDeps = {}): PrFeedSource {
  const gh = deps.gh ?? ghExec;
  const linearApiKey = deps.linearApiKey ?? (() => undefined);
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((line: string) => console.log(line));
  const cacheFile = deps.cacheFile ?? null;
  const listeners = new Set<(snap: FeedSnapshot) => void>();
  const seed = (cacheFile && loadFeedFile(cacheFile)) || emptyFeed();
  let snap: FeedSnapshot = { feed: seed, json: JSON.stringify(seed) };
  let running = false;
  let failures = 0;
  let notBefore = 0;
  let started = false;
  let everyMs = FEED_INTERVAL_MS;
  let lastStart = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (feed: PrFeed) => {
    const json = JSON.stringify(feed);
    if (json === snap.json) return;
    snap = { feed, json };
    for (const fn of [...listeners]) fn(snap);
  };

  async function tick(): Promise<TickResult> {
    if (running) return "busy";
    const t = now().getTime();
    if (t < notBefore) return "backoff";
    const wait = quotaWait(snap.feed, t);
    if (wait) return wait.why;
    running = true;
    lastStart = t;
    const prev = snap.feed;
    try {
      let pins: HotfixPin[] = [];
      if (deps.pinsFile) {
        try {
          pins = readHotfixPins(deps.pinsFile);
        } catch {
          // A missing or unreadable pin file leaves the regular searches available.
        }
      }
      const apiKey = linearApiKey();
      const runNow = () => new Date(t);
      const linear: NonNullable<PrFeed["linear"]> = { enabled: Boolean(apiKey) };
      let linearTickets: LinearHotfixTicket[] | undefined;
      if (apiKey) {
        try {
          linearTickets = await fetchLinearHotfixTickets({ apiKey, fetchImpl: deps.linearFetch, now: runNow });
          linear.ids = linearTickets.length;
        } catch (e) {
          const message = e instanceof Error ? e.message : "request failed";
          linear.error = errText(message.split(apiKey).join("[token]"));
          log(`pr-feed: Linear ${linear.error}`);
        }
      }
      const g = await fetchPrs(gh, pins, { linearTickets, now: runNow });
      const closedBoard = await fetchClosedBoardLinks(
        gh, deps.boardLinks?.() ?? [], new Set(g.prs.map((pr) => linkKey(pr.link))), prev.closed_hotfix_pins, log,
      );
      const closedLinks = [...new Set([...(g.closed_hotfix_pins ?? []), ...closedBoard])];
      let tier3_reviews = prev.tier3_reviews;
      let tier3_error: string | undefined;
      let rate_limit = g.rate_limit;
      try {
        const tier3 = await fetchTier3(gh, g.login);
        tier3_reviews = tier3.prs;
        rate_limit = {
          ...tier3.rate_limit,
          cost: g.rate_limit.cost + tier3.rate_limit.cost,
          pages: g.rate_limit.pages + tier3.rate_limit.pages,
        };
      } catch (e) {
        tier3_error = errText(e) || "request failed";
        log(`pr-feed: Tier 3 ${tier3_error}`);
      }
      // A failed lookup keeps the last good rows and says why in tracked_error.
      let { tracked_prs, tracked_tickets } = prev;
      const trackedErrors: string[] = [];
      if (deps.tracked) {
        try {
          tracked_prs = await fetchTrackedPrs(gh, trackedRefs(deps.tracked, g, prev.tracked_prs));
        } catch (e) {
          trackedErrors.push(`GitHub: ${errText(e)}`);
        }
        try {
          if (apiKey) tracked_tickets = await fetchLinearIssues({ apiKey, ids: deps.tracked.tickets, fetchImpl: deps.linearFetch });
        } catch (e) {
          trackedErrors.push(`Linear: ${errText(String(e instanceof Error ? e.message : e).split(apiKey!).join("[token]"))}`);
        }
        for (const error of trackedErrors) log(`pr-feed: tracked ${error}`);
      }
      const iso = now().toISOString();
      const feed: PrFeed = {
        fetched_at: iso,
        github: { ok: true, login: g.login, error: null, last_ok: iso },
        rate_limit,
        linear,
        prs: g.prs,
        hotfix_tickets: g.hotfix_tickets,
        ...(tier3_reviews ? { tier3_reviews } : {}),
        ...(tier3_error ? { tier3_error } : {}),
        ...(closedLinks.length ? { closed_hotfix_pins: closedLinks } : {}),
        ...(tracked_prs ? { tracked_prs } : {}),
        ...(tracked_tickets ? { tracked_tickets } : {}),
        ...(trackedErrors.length ? { tracked_error: trackedErrors.join("; ") } : {}),
      };
      failures = 0;
      notBefore = 0;
      set(feed);
      if (cacheFile) {
        try {
          saveFeedFile(cacheFile, feed);
        } catch (e) {
          log(`pr-feed: could not write ${FEED_FILE}: ${errText(e)}`);
        }
      }
      const r = rate_limit;
      log(`pr-feed: ok prs=${g.prs.length} pages=${r.pages} cost=${r.cost} remaining=${r.remaining}`);
      return "ok";
    } catch (e) {
      const error = errText(e);
      failures++;
      notBefore = now().getTime() + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1];
      set({ ...prev, fetched_at: now().toISOString(), github: { ...prev.github, ok: false, error } });
      log(`pr-feed: error ${error}`);
      return "error";
    } finally {
      running = false;
    }
  }

  // One run, then the next one scheduled. Only one loop waits at a time: a new loop clears the pending timer.
  async function loop() {
    clearTimeout(timer);
    await tick().catch(() => "error");
    if (!started) return;
    const t = now().getTime();
    const wait = quotaWait(snap.feed, t);
    clearTimeout(timer);
    timer = setTimeout(loop, Math.max(everyMs, notBefore - t, wait ? wait.until - t : 0));
    timer.unref?.();
  }

  return {
    current: () => snap,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    tick,
    start(ms = FEED_INTERVAL_MS) {
      if (started) return;
      started = true;
      everyMs = ms;
      void loop();
    },
    refresh() {
      if (!started) return { started: false, reason: "off" };
      if (running) return { started: false, reason: "in-flight" };
      const t = now().getTime();
      if (t - lastStart < REFRESH_MIN_MS) return { started: false, reason: "debounced" };
      if (t < notBefore || quotaWait(snap.feed, t)) return { started: false, reason: "quota" };
      void loop();
      return { started: true };
    },
    close() {
      started = false;
      clearTimeout(timer);
      timer = undefined;
      listeners.clear();
    },
  };
}
