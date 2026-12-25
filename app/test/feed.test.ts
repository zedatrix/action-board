import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_MS,
  FLEET,
  GH_QUERY,
  HOTFIX_SEARCH_QUERY,
  LOW_QUOTA,
  MAX_HEAD_SCAN_PAGES,
  MAX_PAGES,
  NOT_HUMAN,
  PAGE_COST,
  REFRESH_MIN_MS,
  SEARCH_QUERY,
  SLOW_INTERVAL_MS,
  SLOW_QUOTA,
  TIER3_SEARCH_QUERY,
  PAGE_SIZE,
  createPrFeed,
  errText,
  fetchClosedBoardLinks,
  fetchPrs,
  fetchTier3,
  normalizePr,
  type Gh,
} from "../server/feed";
import { isRepoQuery, repoPage } from "./feed-pr";
import { fetchLinearHotfixIds, fetchLinearHotfixTickets } from "../server/linearHotfix.mjs";
import fixture from "./fixtures/pr-1986.json";
import { openReasons } from "../src/prFeed";
import { emptyFeed, isPrFeed, type PrFeed } from "../src/feedTypes";
import { HOTFIX_PINS_FILE } from "../server/hotfixPins.mjs";

type Json = Record<string, any>;

// A search node as GitHub returns it for the query in server/feed.ts.
const node = (over: Json = {}): Json => ({
  number: 2070,
  title: "Payroll BE-38b: payroll reminder notification",
  url: "https://github.com/ROWSHR/rowsone/pull/2070",
  additions: 120,
  deletions: 8,
  reviewDecision: "REVIEW_REQUIRED",
  createdAt: "2026-11-20T08:30:00Z",
  updatedAt: "2026-11-25T10:00:00Z",
  headRefName: "payroll/be-38b",
  baseRefName: "payroll",
  repository: { name: "rowsone" },
  author: { login: "zed" },
  labels: { nodes: [{ name: "payroll", color: "0e8a16" }] },
  totalCommentsCount: 3,
  reviewThreads: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
  ...over,
});

const counts = (state: string, runs: Record<string, number>, statuses: Record<string, number> = {}) => ({
  nodes: [
    {
      commit: {
        statusCheckRollup: {
          state,
          contexts: {
            checkRunCountsByState: Object.entries(runs).map(([s, count]) => ({ state: s, count })),
            statusContextCountsByState: Object.entries(statuses).map(([s, count]) => ({ state: s, count })),
          },
        },
      },
    },
  ],
});

let idSequence = 0;
const thread = (isResolved: boolean, body = "Please rename this.", url = "https://github.com/ROWSHR/rowsone/pull/2070#discussion_r1") => ({
  id: `thread_${++idSequence}`,
  isResolved,
  comments: { nodes: [{ author: { login: "ari" }, path: "app/x.ts", body, url }] },
});

const withThreads = (threads: Json[], totalCount = threads.length, login = "zed") =>
  normalizePr(
    node({ reviewThreads: { totalCount, nodes: threads.map(({ id, isResolved }) => ({ id, isResolved })) } }),
    login,
    new Map(threads.map((t) => [t.id, t.comments.nodes[0]])),
  );

describe("normalizePr", () => {
  it("maps the fields and sets mine from the viewer login", () => {
    const pr = normalizePr(node(), "zed");
    expect(pr).toEqual({
      link: "https://github.com/ROWSHR/rowsone/pull/2070",
      repo: "rowsone",
      number: 2070,
      title: "Payroll BE-38b: payroll reminder notification",
      author: "zed",
      mine: true,
      base: "payroll",
      head: "payroll/be-38b",
      review_decision: "REVIEW_REQUIRED",
      head_oid: "",
      reviewers: [],
      ci: "none",
      checks: { passed: 0, failed: 0, pending: 0 },
      failing_checks: 0,
      labels: [{ name: "payroll", color: "0e8a16" }],
      comments: 3,
      additions: 120,
      deletions: 8,
      unresolved_count: 0,
      unresolved_more: false,
      unresolved: [],
      created_at: "2026-11-20T08:30:00Z",
      updated_at: "2026-11-25T10:00:00Z",
    });
    expect(normalizePr(node(), "someone-else").mine).toBe(false);
    expect(normalizePr(node({ author: null }), "zed")).toMatchObject({ author: "unknown", mine: false });
    expect(normalizePr(node({ reviewDecision: null }), "zed").review_decision).toBeNull();
  });

  it("carries createdAt as created_at, empty when it is missing or not a string", () => {
    expect(normalizePr(node(), "zed").created_at).toBe("2026-11-20T08:30:00Z");
    expect(normalizePr(node({ createdAt: undefined }), "zed").created_at).toBe("");
    expect(normalizePr(node({ createdAt: null }), "zed").created_at).toBe("");
    expect(normalizePr(node({ createdAt: 1700000000 }), "zed").created_at).toBe("");
    expect(GH_QUERY).toMatch(/reviewDecision createdAt updatedAt/);
  });

  it("counts failing checks from the per-state counts across check runs and status contexts", () => {
    const pr = normalizePr(
      node({
        commits: counts(
          "FAILURE",
          { SUCCESS: 5, SKIPPED: 2, NEUTRAL: 1, FAILURE: 1, TIMED_OUT: 1, CANCELLED: 1, ACTION_REQUIRED: 1, STARTUP_FAILURE: 1, IN_PROGRESS: 2, QUEUED: 1 },
          { SUCCESS: 1, ERROR: 1, FAILURE: 1, PENDING: 1, EXPECTED: 1 },
        ),
      }),
      "zed",
    );
    expect(pr.checks).toEqual({ passed: 9, failed: 7, pending: 5 });
    expect(pr.failing_checks).toBe(7);
    expect(pr.ci).toBe("failing");
    expect(normalizePr(node({ commits: counts("SUCCESS", { SUCCESS: 6, SKIPPED: 2 }) }), "zed")).toMatchObject({ ci: "passing", failing_checks: 0, checks: { passed: 8, failed: 0, pending: 0 } });
    expect(normalizePr(node({ commits: counts("PENDING", { SUCCESS: 28, IN_PROGRESS: 1 }) }), "zed")).toMatchObject({ ci: "pending", checks: { passed: 28, failed: 0, pending: 1 } });
    // A failure while others still run is failing, whatever the rollup says.
    expect(normalizePr(node({ commits: counts("PENDING", { FAILURE: 1, IN_PROGRESS: 1 }) }), "zed").ci).toBe("failing");
  });

  it("falls back to the context nodes when the counts are missing", () => {
    const roll = {
      state: "FAILURE",
      contexts: {
        nodes: [
          { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
          { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SKIPPED" },
          { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "TIMED_OUT" },
          { __typename: "CheckRun", name: "e2e", status: "COMPLETED", conclusion: "STARTUP_FAILURE" },
          { __typename: "CheckRun", name: "deploy", status: "IN_PROGRESS", conclusion: null },
          { __typename: "StatusContext", context: "ci/legacy", state: "ERROR" },
          { __typename: "StatusContext", context: "ci/ok", state: "SUCCESS" },
          { __typename: "StatusContext", context: "ci/wait", state: "PENDING" },
        ],
      },
    };
    const pr = normalizePr(node({ commits: { nodes: [{ commit: { statusCheckRollup: roll } }] } }), "zed");
    expect(pr.checks).toEqual({ passed: 3, failed: 3, pending: 2 });
    expect(pr.failing_checks).toBe(3);
    expect(pr.ci).toBe("failing");
  });

  it("lists all fetched open threads, cuts bodies to 400 and keeps only github.com URLs", () => {
    const threads = [
      thread(true, "resolved"),
      thread(false, "x".repeat(1000)),
      thread(false, "evil", "javascript:alert(1)"),
      thread(false, "http", "http://github.com/ROWSHR/rowsone/pull/2070#x"),
      ...Array.from({ length: 10 }, (_, i) => thread(false, `open ${i}`)),
      { id: "empty", isResolved: false, comments: { nodes: [] } },
    ];
    const pr = withThreads(threads);
    // The thread with no comment has nothing to show, so it is not counted.
    expect(pr.unresolved_count).toBe(13);
    expect(pr.unresolved_more).toBe(false);
    expect(pr.unresolved).toHaveLength(13);
    expect(pr.unresolved[0]).toEqual({ author: "ari", path: "app/x.ts", body: "x".repeat(400), url: "https://github.com/ROWSHR/rowsone/pull/2070#discussion_r1" });
    expect(pr.unresolved[1].url).toBe("");
    expect(pr.unresolved[2].url).toBe("");
    expect(pr.unresolved.map((t) => t.body).slice(3)).toEqual(Array.from({ length: 10 }, (_, i) => `open ${i}`));
    expect(normalizePr(node({ url: "https://evil.example/pull/1" }), "zed").link).toBe("");
  });

  it("uses GitHub’s total comment count and keeps no PR description", () => {
    const pr = normalizePr(node({ totalCommentsCount: 9, comments: { totalCount: 4 }, body: "b".repeat(7000) }), "zed");
    expect(pr.comments).toBe(9);
    expect("body" in pr).toBe(false);
  });

  it("counts human open threads only, newest first, and flags more threads than were fetched", () => {
    const at = (iso: string, login: string, body: string, __typename = "User") => ({
      id: `thread_${++idSequence}`,
      isResolved: false,
      comments: { totalCount: 1, nodes: [{ author: { login, __typename }, path: "a.ts", body, url: "https://github.com/ROWSHR/rowsone/pull/2070#r", createdAt: iso }] },
    });
    const threads = [
      at("2026-11-20T10:00:00Z", "vlad", "oldest human"),
      at("2026-11-25T10:00:00Z", "cursor[bot]", "bot"),
      at("2026-11-24T10:00:00Z", "allen", "newest human"),
      { ...at("2026-11-26T10:00:00Z", "allen", "resolved"), isResolved: true },
      at("2026-11-23T10:00:00Z", "zedatrix", "Looks fine.\n\n— Six"),
    ];
    const pr = withThreads(threads, 14, "zedatrix");
    expect(pr.unresolved.map((t) => t.body)).toEqual(["newest human", "oldest human"]);
    expect(pr.unresolved_count).toBe(2);
    expect(pr.unresolved_more).toBe(true);
    expect(withThreads(threads, 5, "zedatrix").unresolved_more).toBe(false);
  });
});

describe("human review authors", () => {
  const t = (login: string | null, body: string, __typename = "User") => ({
    id: `thread_${++idSequence}`, isResolved: false,
    comments: { nodes: [{ author: login === null ? null : { login, __typename }, body }] },
  });
  const kept = (...threads: Json[]) => withThreads(threads, threads.length, "zedatrix").unresolved.map((x) => x.body);

  it("drops Bot accounts, [bot] logins and the tool denylist, in any case", () => {
    expect(kept(t("cursor", "a", "Bot"), t("some-app", "b", "Bot"), t("cursor[bot]", "c"), t("github-actions", "d"))).toEqual([]);
    for (const login of NOT_HUMAN) expect(kept(t(login.toUpperCase(), "x"))).toEqual([]);
    expect(NOT_HUMAN).toContain("linear-code");
  });

  it("drops the viewer's fleet-signed comments and keeps identical text from other users", () => {
    expect(FLEET).toEqual(["Six", "Starbuck", "Tyrol", "Cally", "Baltar", "Grok Bot"]);
    const signed = [
      "[Cally] The migration needs an index.",
      "Cally: please rename this.",
      "**Cally** rename this",
      "**Tyrol:** blocking",
      "— Six here: check the permissions",
      "-- Six. Check the null case",
      "– Starbuck: ok",
      "  [grok bot] nit  ",
      "This needs a test.\n\n— Six",
      "This needs a test.\n-- Baltar",
      "Rename it.\n– Grok Bot\n",
    ];
    for (const body of signed) {
      expect(kept(t("zedatrix", body))).toEqual([]);
      expect(kept(t("aribennett1", body))).toEqual([body]);
    }
  });

  it("keeps unsigned viewer comments and comments with a deleted author", () => {
    const human = [
      "Please rename this.",
      "I asked Cally about this and she agreed.",
      "Six of these calls can go.",
      "Sixty: too many retries",
      "Thanks — Six fixed it yesterday",
      "Callyope: nope",
    ];
    expect(kept(...human.map((b) => t("zedatrix", b)))).toEqual(human);
    expect(kept(t(null, "ghost account"))).toEqual(["ghost account"]);
  });

  it("keeps human review bodies from the PR fixture", () => {
    const entries = [
      ...fixture.pullRequest.latestReviews.nodes,
      ...fixture.threadNodes.flatMap((thread) => thread.comments.nodes),
    ];
    const reviews = entries.filter((r) => r.body && ["example-user-2", "example-user-3"].includes(r.author.login));
    expect(reviews.map((r) => r.author.login)).toEqual(["example-user-3", "example-user-2"]);
    expect(kept(...reviews.map((r) => t(r.author.login, r.body, r.author.__typename))))
      .toEqual(reviews.map((r) => r.body.slice(0, 400)));
  });

  it.each(["aribennett1", "allenmabraham", "reedmaniac", "vladutdb", "ephraimschnaidman"])(
    "keeps review and thread authors with login %s", (login) => {
      const body = "Cally: following up.";
      expect(withThreads([t(login, body)]).unresolved[0]).toMatchObject({ author: login, body });
      const latestReviews = { nodes: [{ author: { login, __typename: "User" }, body, state: "COMMENTED" }] };
      expect(normalizePr(node({ latestReviews }), "zedatrix").reviewers[0].login).toBe(login);
    },
  );
});

describe("reviewers", () => {
  const login = "allenmabraham";
  const at = "2026-11-25T12:00:00Z";
  const headRefOid = "4da8ec8913b8b888820645a79ecb079222d43dd3";
  const review = (state: string, oid = "05e275599c85c31ebc1ac3c8bcbbac1daae6fb4a", author = login, body = "") =>
    ({ author: { login: author, __typename: "User" }, state, submittedAt: at, commit: { oid }, body });
  const request = (login: string, __typename = "User") => ({ requestedReviewer: { __typename, login } });

  it("keeps a standing change request on an older head after a comment or another reviewer's request", () => {
    const pr = normalizePr(node({
      headRefOid,
      latestOpinionatedReviews: { nodes: [review("CHANGES_REQUESTED")] },
      latestReviews: { nodes: [review("COMMENTED", headRefOid)] },
      reviewRequests: { nodes: [request("reedmaniac"), request("cursor"), request("zed"), request("team", "Team")] },
    }), "zed");
    expect(pr.reviewers).toEqual([
      { login: "reedmaniac", state: "REQUESTED", at: "", commit: "", on_head: false, requested: true },
      { login, state: "CHANGES_REQUESTED", at, commit: "05e27559", on_head: false, requested: false },
    ]);
    expect(openReasons(pr)).toEqual(["changes requested by Allen · pushed since, not re-requested"]);
  });

  it.each(["APPROVED", "DISMISSED"])("replaces the standing change request when the reviewer becomes %s", (state) => {
    const pr = normalizePr(node({
      headRefOid,
      reviewDecision: "CHANGES_REQUESTED",
      latestOpinionatedReviews: { nodes: [review(state, headRefOid)] },
      latestReviews: { nodes: [review("CHANGES_REQUESTED")] },
    }), "zed");
    expect(pr.reviewers).toEqual([{ login, state, at, commit: "4da8ec89", on_head: true, requested: false }]);
    expect(openReasons(pr)).toEqual([]);
  });

  it("filters fleet-signed reviews on the viewer's account and keeps signed-looking bodies from other reviewers", () => {
    const signed = review("APPROVED", headRefOid, "zedatrix", "Cally: Looks good.");
    const { body: _, ...opinionated } = signed;
    const pr = normalizePr(node({
      latestOpinionatedReviews: { nodes: [opinionated] },
      latestReviews: { nodes: [signed, review("COMMENTED", headRefOid, "aribennett1", signed.body), review("APPROVED", headRefOid, "zed")] },
    }), "zedatrix");
    expect(pr.reviewers.map((r) => r.login)).toEqual(["aribennett1"]);
  });
});

const page = (nodes: Json[], hasNextPage: boolean, endCursor: string | null, rl: Json = { cost: 1, remaining: 4000, limit: 5000, resetAt: "2026-11-26T21:00:00Z" }) =>
  JSON.stringify({ data: { viewer: { login: "zed" }, rateLimit: rl, search: { pageInfo: { hasNextPage, endCursor }, nodes } } });

const tier3Node = (over: Json = {}) => node({
  state: "OPEN", isDraft: false, author: { login: "ari" }, title: "Fix ROWS-1234",
  repository: { name: "rows-admin" }, url: "https://github.com/ROWSHR/rows-admin/pull/2070",
  headRefOid: "abcdef1234567890123456789012345678901234",
  labels: { nodes: [{ name: "review-tier:3" }] }, commits: counts("SUCCESS", { SUCCESS: 2 }),
  ...over,
});

describe("fetchTier3", () => {
  it("passes the viewer as a variable, pages the labeled search, and normalizes reviews and CI", async () => {
    const humanApproval = (login: string, submittedAt: string) => ({
      state: "APPROVED", author: { login, __typename: "User" }, submittedAt,
      commit: { oid: tier3Node().headRefOid },
    });
    const pr = tier3Node({
      allReviews: { nodes: [{ ...humanApproval("Alba", "2026-12-02T13:00:00Z"), body: "Looks good" }] },
      latestOpinionatedReviews: { nodes: [humanApproval("Wren", "2026-12-02T14:00:00Z")] },
      ownReviews: { nodes: [{
        state: "APPROVED", body: "**Cally QA:** Approved at `abcdef1`", author: { login: "zedatrix" },
        submittedAt: "2026-12-02T12:00:00Z", commit: { oid: tier3Node().headRefOid },
      }] },
      reviewRequests: { nodes: [{ requestedReviewer: { login: "zedatrix" } }] },
    });
    const gh = vi.fn<Gh>().mockResolvedValueOnce(page([pr], true, "tier-next"))
      .mockResolvedValueOnce(page([pr, tier3Node({ isDraft: true }), tier3Node({ number: 42, url: "https://github.com/ROWSHR/rows-admin/pull/42" })], false, null));
    const result = await fetchTier3(gh, "zedatrix");
    const [first, second] = gh.mock.calls.map(([args]) => args);
    expect(first.slice(0, 2)).toEqual(["api", "graphql"]);
    expect(first).toContain('q=repo:ROWSHR/rows-backend repo:ROWSHR/rows-frontend repo:ROWSHR/rows-admin is:pr is:open archived:false draft:false label:"review-tier:3"');
    expect(first).toContain("reviewer=zedatrix");
    expect(first[3]).toContain("$reviewer: String!");
    expect(first[3]).toContain("ownReviews: reviews(last: 50, author: $reviewer)");
    expect(first[3]).toContain("latestOpinionatedReviews(first: 20) { nodes { body } }");
    expect(first[3]).toContain("allReviews: reviews(last: 100) { nodes { state submittedAt body commit { oid } author { login __typename } } }");
    expect(first[3]).toContain(`first: ${PAGE_SIZE}, after: $cursor`);
    expect(first[3]).not.toContain("zedatrix");
    expect(second).toEqual([...first, "-f", "cursor=tier-next"]);
    expect(result.rate_limit).toMatchObject({ pages: 2, cost: 2 });
    expect(result.prs.map(({ number }) => number)).toEqual([2070, 42]);
    expect(result.prs[0]).toMatchObject({
      repo: "rows-admin", cally: "approved", ethan: "needed", requested: true,
      ci: "passing", checks: { passed: 2, failed: 0, pending: 0 }, ticket: { id: "ROWS-1234" },
      otherHumanApprovalsAtHead: 2, otherHumanApproversAtHead: ["Alba", "Wren"],
    });
  });
});

describe("fetchPrs", () => {
  it("supplies every non-null variable declared by each GraphQL call", async () => {
    const openThread = thread(false);
    const pinnedPr = node({ state: "OPEN", reviewThreads: { nodes: [openThread] } });
    const pin = { url: pinnedPr.url, owner: "ROWSHR", repo: "rowsone", number: pinnedPr.number };
    const gh: Gh = async (args) => {
      expect(args.slice(0, 3)).toEqual(["api", "graphql", "-f"]);
      const query = args[3];
      const declarations = query.match(/^query=query(?:\s+\w+)?\s*\(([^)]*)\)/)?.[1] ?? "";
      for (const [, name, type] of declarations.matchAll(/\$(\w+)\s*:\s*([\w[\]!]+)/g)) {
        if (!type.endsWith("!")) continue;
        const field = args.find((arg, index) =>
          (args[index - 1] === "-f" || args[index - 1] === "-F") && arg.startsWith(`${name}=`),
        );
        expect(field, `missing value for $${name} in ${declarations}`).toMatch(/=.+/);
      }
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`number=${pin.number}`)) {
        return JSON.stringify({ data: { repository: { pullRequest: pinnedPr }, rateLimit: { cost: 1 } } });
      }
      if (query.includes("nodes(ids:")) {
        return JSON.stringify({ data: { nodes: [openThread], rateLimit: { cost: 1 } } });
      }
      return page([], false, null);
    };

    const result = await fetchPrs(gh, [pin], { linearIds: new Set(["ROWS-101"]) });
    expect(result.prs[0]).toMatchObject({ pinned_hotfix: true, unresolved_count: 1 });
  });

  it("pages with the cursor until hasNextPage is false, sums the cost and keeps the last remaining", async () => {
    const calls: string[][] = [];
    const gh: Gh = async (args) => {
      calls.push(args);
      if (isRepoQuery(args)) return repoPage(undefined, { remaining: 3994, limit: 5000, resetAt: "2026-11-26T21:00:00Z" });
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null, { cost: 1, remaining: 3996, limit: 5000, resetAt: "2026-11-26T21:00:00Z" });
      return args.includes("cursor=c1")
        ? page([node({ number: 2, url: "https://github.com/ROWSHR/a/pull/2", author: { login: "ari" }, updatedAt: "2026-11-26T09:00:00Z" })], false, "c2", { cost: 2, remaining: 3997, limit: 5000, resetAt: "2026-11-26T21:00:00Z" })
        : page([node({ number: 1, url: "https://github.com/ROWSHR/a/pull/1" }), { }], true, "c1");
    };
    const r = await fetchPrs(gh);
    expect(calls).toHaveLength(5);
    expect(calls.slice(3).map((args) => args.find((arg) => arg.startsWith("repo=")))).toEqual(["repo=rows-backend", "repo=rows-frontend"]);
    expect(calls[0]).toEqual(["api", "graphql", "-f", `query=${GH_QUERY}`, "-f", `q=${SEARCH_QUERY}`, "-f", "searchType=ISSUE"]);
    expect(calls[1].slice(-2)).toEqual(["-f", "cursor=c1"]);
    expect(calls[2]).toEqual(["api", "graphql", "-f", `query=${GH_QUERY}`, "-f", `q=${HOTFIX_SEARCH_QUERY}`, "-f", "searchType=ISSUE"]);
    expect(SEARCH_QUERY).toBe("org:ROWSHR is:pr is:open archived:false involves:@me");
    expect(GH_QUERY).toMatch(/viewer \{ login \}/);
    expect(GH_QUERY).toMatch(/rateLimit \{ cost remaining limit resetAt \}/);
    expect(GH_QUERY).toMatch(/first: 25, after: \$cursor/);
    expect(r.login).toBe("zed");
    expect(r.rate_limit).toEqual({ cost: 6, remaining: 3994, limit: 5000, resetAt: "2026-11-26T21:00:00Z", pages: 3 });
    expect(r.prs.map((p) => [p.number, p.mine])).toEqual([
      [2, false],
      [1, true],
    ]);
  });

  it("pages hotfixes and deduplicates by repo and number, keeping the involves result", async () => {
    const backend = node({ number: 7, repository: { name: "rows-backend" }, baseRefName: "master", url: "https://github.com/ROWSHR/rows-backend/pull/7" });
    const frontend = node({ number: 7, repository: { name: "rows-frontend" }, baseRefName: "Hot-Fix/7", url: "https://github.com/ROWSHR/rows-frontend/pull/7" });
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([backend], false, null);
      expect(args).toContain(`q=${HOTFIX_SEARCH_QUERY}`);
      if (args.includes("cursor=hotfix-next")) return page([frontend], false, null);
      return page([{ ...backend, url: backend.url.toLowerCase(), title: "Supplemental copy" }], true, "hotfix-next");
    });
    expect(result.prs.map(({ repo, number, title, involves }) => ({ repo, number, title, involves }))).toEqual([
      { repo: "rows-backend", number: 7, title: backend.title, involves: true },
      { repo: "rows-frontend", number: 7, title: frontend.title, involves: false },
    ]);
  });

  it("discovers the exact GitHub hotfix labels and includes dev PRs without duplicating involved PRs", async () => {
    const label = "Hotfix ⚠️";
    const labeled = (number: number, repo = "rows-backend") => node({
      number, repository: { name: repo }, baseRefName: "dev", url: `https://github.com/ROWSHR/${repo}/pull/${number}`,
      labels: { nodes: [...Array.from({ length: 8 }, () => ({ name: "fix" })), { name: label }] },
    });
    const queries: string[] = [];
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) {
        expect(args[3]).toContain("labels(first: 100)");
        expect(args.slice(6)).toEqual(["-F", "labels=true", "-F", "scanHeads=false"]);
        const names = args.includes("repo=rows-backend") ? [label, "hot"] : ["fix"];
        return repoPage({ labels: { nodes: names.map((name) => ({ name })) } }, { cost: 2, remaining: 3991 });
      }
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([labeled(11), labeled(12, "crm")], false, null);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      queries.push(args.find((arg) => arg.startsWith("q="))!);
      return page([labeled(11), labeled(13)], false, null, { cost: 3, remaining: 3993 });
    });
    expect(queries).toEqual(['q=repo:ROWSHR/rows-backend is:pr is:open archived:false label:"Hotfix ⚠️"']);
    expect(result.prs.map(({ number, base, hotfix_label, involves }) => ({ number, base, hotfix_label, involves }))).toEqual([
      { number: 11, base: "dev", hotfix_label: true, involves: true },
      { number: 12, base: "dev", hotfix_label: true, involves: true },
      { number: 13, base: "dev", hotfix_label: true, involves: false },
    ]);
    expect(result.rate_limit).toMatchObject({ cost: 9, remaining: 3991, pages: 3 });
  });

  it("batches injected Linear IDs, checks title and head boundaries, and discovers branch-only PRs", async () => {
    const pr = (number: number, over: Json) => node({
      number, repository: { name: "rows-backend" }, baseRefName: "dev", url: `https://github.com/ROWSHR/rows-backend/pull/${number}`,
      ...over,
    });
    const involved = pr(1, { title: "Changes for rows-105" });
    const bySearch = pr(2, { headRefName: "ethan/rows-102-updates" });
    const headOnly = pr(3, { headRefName: "ethan/chore/rows-101-updates", state: "OPEN" });
    const unrelated = pr(4, { title: "ROWS-1020", headRefName: "feature/xrows-102", body: "ROWS-102" });
    const batches: string[][] = [];
    const releases: string[] = [];
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) {
        expect(args[3]).toContain("pullRequests(states: [OPEN, MERGED, CLOSED]");
        if (args.includes("cursor=heads-next")) {
          expect(args.slice(6)).toEqual(["-F", "labels=false", "-F", "scanHeads=true", "-f", "cursor=heads-next"]);
          return repoPage({ pullRequests: { nodes: [headOnly], pageInfo: { hasNextPage: false } } });
        }
        expect(args.slice(6)).toEqual(["-F", "labels=true", "-F", "scanHeads=true"]);
        const hasNextPage = args.includes("repo=rows-backend");
        return repoPage({ labels: { nodes: [] }, pullRequests: { nodes: [], pageInfo: { hasNextPage, endCursor: "heads-next" } } });
      }
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([involved, unrelated], false, null);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      if (args.includes("number=3")) return JSON.stringify({ data: { repository: { pullRequest: headOnly }, rateLimit: { cost: 1 } } });
      const q = args.find((arg) => arg.startsWith("q="))!;
      if (q.includes("sort:created-desc")) {
        releases.push(q);
        expect(args).not.toContain("cursor=release-next");
        return page([], true, "release-next");
      }
      expect(args).toContain("searchType=ISSUE_ADVANCED");
      expect(q).toMatch(/^q=repo:ROWSHR\/rows-(backend|frontend) is:pr \(/);
      expect(q).not.toContain("is:open");
      batches.push(q.match(/ROWS-\d+/g) ?? []);
      return page(q.includes("rows-backend") && q.includes("ROWS-102 ") ? [bySearch, { ...unrelated, number: 44, url: `${unrelated.url}4` }] : [], false, null);
    }, [], { linearIds: new Set(Array.from({ length: 52 }, (_, i) => `rows-${101 + i}`)) });
    expect(batches).toHaveLength(20);
    expect(batches.every((batch) => batch.length === 5)).toBe(true);
    expect(batches[9].at(-1)).toBe("ROWS-150");
    expect(batches[19].at(-1)).toBe("ROWS-150");
    expect(releases).toEqual(["rows-backend", "rows-frontend"].flatMap((repo) =>
      ["master", "main"].map((base) => `q=repo:ROWSHR/${repo} is:pr base:${base} sort:created-desc`),
    ));
    expect(result.prs.map(({ number, involves, linear_hotfix }) => [number, involves, linear_hotfix])).toEqual([
      [1, true, true], [4, true, undefined], [2, false, true], [3, false, true],
    ]);
  });

  it("asks GitHub to order the head scan by updatedAt descending", async () => {
    await fetchPrs(async (args) => {
      if (!isRepoQuery(args)) return page([], false, null);
      expect(args[3]).toMatch(/pullRequests\([^)]*orderBy: \{ field: UPDATED_AT, direction: DESC \}[^)]*\)/);
      expect(args[3]).toMatch(/nodes \{[^}]*\bheadRefName\b[^}]*\bupdatedAt\b[^}]*\}/);
      return repoPage();
    }, [], { linearIds: new Set(["ROWS-101"]) });
  });

  it("caps the head scan at three pages per repository", async () => {
    const requests: Record<string, (string | undefined)[]> = {};
    const now = () => new Date("2026-11-30T12:00:00Z");
    await fetchPrs(async (args) => {
      if (!isRepoQuery(args)) return page([], false, null);
      const repo = args.find((arg) => arg.startsWith("repo="))!.slice(5);
      const repoRequests = (requests[repo] ??= []);
      repoRequests.push(args.find((arg) => arg.startsWith("cursor=")));
      const pageNumber = repoRequests.length;
      return repoPage({ pullRequests: {
        nodes: [{ updatedAt: "2026-11-29T12:00:00Z" }],
        pageInfo: { hasNextPage: pageNumber < 5, endCursor: `heads-${pageNumber}` },
      } });
    }, [], { linearIds: new Set(["ROWS-101"]), now });
    expect(MAX_HEAD_SCAN_PAGES).toBe(3);
    expect(requests).toEqual({
      "rows-backend": [undefined, "cursor=heads-1", "cursor=heads-2"],
      "rows-frontend": [undefined, "cursor=heads-1", "cursor=heads-2"],
    });
  });

  it("stops the head scan when the oldest PR on a page is more than 90 days old", async () => {
    const cursors: (string | undefined)[] = [];
    const now = () => new Date("2026-11-30T12:00:00Z");
    await fetchPrs(async (args) => {
      if (!isRepoQuery(args)) return page([], false, null);
      if (!args.includes("repo=rows-backend")) return repoPage();
      cursors.push(args.find((arg) => arg.startsWith("cursor=")));
      const timestamps = cursors.length === 1
        ? ["2026-09-01T12:00:00Z"]
        : ["2026-09-01T12:00:00Z", "2026-09-01T11:59:59Z"];
      return repoPage({ pullRequests: {
        nodes: timestamps.map((updatedAt) => ({ updatedAt })),
        pageInfo: { hasNextPage: cursors.length < 3, endCursor: `heads-${cursors.length}` },
      } });
    }, [], { linearIds: new Set(["ROWS-101"]), now });
    expect(cursors).toEqual([undefined, "cursor=heads-1"]);
  });

  it("finds merged hotfixes when the ticket ID appears only in the head branch", async () => {
    const pr = node({
      repository: { name: "rows-backend" }, url: "https://github.com/ROWSHR/rows-backend/pull/2070",
      state: "MERGED", mergedAt: "2026-11-29T10:00:00Z", baseRefName: "dev", headRefName: "feature/rows-101-fix",
    });
    const ticket = { id: "ROWS-101", url: "https://linear.app/rows/issue/ROWS-101", title: "Hotfix issue", status: "In Progress", completed: false, prUrls: [] };
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args) && args.includes("repo=rows-backend")) {
        return repoPage({ pullRequests: { nodes: [{ number: pr.number, url: pr.url, headRefName: pr.headRefName }] } });
      }
      if (isRepoQuery(args)) return repoPage();
      if (args.includes("number=2070")) {
        return JSON.stringify({ data: { repository: { pullRequest: pr }, rateLimit: { cost: 1 } } });
      }
      return page([], false, null);
    }, [], { linearTickets: [ticket] });
    expect(result.prs).toMatchObject([{
      link: pr.url, merged_hotfix: true, ticket: { id: ticket.id, url: ticket.url, title: ticket.title },
    }]);
  });

  it("groups all PR states across both repos, resolves attachments and leaves unrelated PRs ungrouped", async () => {
    const makePr = (number: number, repo: string, fields: Json) => node({
      number, repository: { name: repo }, baseRefName: "dev",
      url: `https://github.com/ROWSHR/${repo}/pull/${number}`, ...fields,
    });
    const open = makePr(1, "rows-backend", { title: "ROWS-101 fix", state: "OPEN" });
    const closed = makePr(1, "rows-frontend", { title: "First attempt", headRefName: "hotfix/rows-101", state: "CLOSED" });
    const merged = makePr(2, "rows-frontend", {
      title: "ROWS-101 ship fix", baseRefName: "main", state: "MERGED", mergedAt: "2026-11-29T12:00:00Z",
    });
    const attached = makePr(3, "rows-backend", {
      title: "Backport", baseRefName: "release-1", state: "MERGED", mergedAt: "2026-11-28T12:00:00Z",
    });
    const orphan = makePr(4, "rows-backend", { title: "Unrelated PR", baseRefName: "main", state: "OPEN" });
    const ticket = (id: string, prUrls: string[] = []) => ({
      id, url: `https://linear.app/rows/issue/${id}`, title: id, status: "In Progress", completed: false, prUrls,
    });
    const first = ticket("ROWS-101", [attached.url, merged.url]);
    const second = ticket("ROWS-102", [open.url.toLowerCase()]);
    const empty = ticket("ROWS-103");
    const lookups: string[][] = [];
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([open], false, null);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([orphan], false, null);
      if (args.includes("searchType=ISSUE_ADVANCED")) {
        const backend = args.some((arg) => arg.startsWith("q=repo:ROWSHR/rows-backend"));
        return page(backend ? [open] : [closed, merged, closed], false, null);
      }
      if (args.some((arg) => arg.startsWith("number="))) {
        lookups.push(args);
        return JSON.stringify({ data: { repository: { pullRequest: attached }, rateLimit: { cost: 1 } } });
      }
      return page([], false, null);
    }, [], { linearTickets: [first, second, empty] });

    expect(lookups).toEqual([expect.arrayContaining(["owner=ROWSHR", "repo=rows-backend", "number=3"])]);
    const { hotfix_tickets: groups, prs } = result;
    expect(groups).toHaveLength(3);
    expect(groups[0]).toMatchObject({ id: first.id, url: first.url, title: first.title, status: first.status, completed: false });
    expect(groups[0].prs.map(({ link, repo, number, state, base }) => [link, repo, number, state, base])).toEqual([
      [open.url, "rows-backend", 1, "OPEN", "dev"],
      [merged.url, "rows-frontend", 2, "MERGED", "main"],
      [attached.url, "rows-backend", 3, "MERGED", "release-1"],
      [closed.url, "rows-frontend", 1, "CLOSED", "dev"],
    ]);
    expect(groups[1]).toMatchObject({ id: second.id, prs: [{ link: open.url }] });
    expect(groups[2]).toMatchObject({ id: empty.id, prs: [] });
    expect(prs.map(({ link }) => link)).toEqual([open.url, orphan.url]);
    expect(groups.flatMap(({ prs }) => prs).map(({ link }) => link)).not.toContain(orphan.url);
  });

  it("caps extra attachment lookups at 40 per feed run", async () => {
    const lookedUp: string[] = [];
    const result = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      const number = args.find((arg) => arg.startsWith("number="));
      if (!number) return page([], false, null);
      lookedUp.push(number);
      return JSON.stringify({ data: { repository: { pullRequest: null }, rateLimit: { cost: 1 } } });
    }, [], { linearTickets: [{
      id: "ROWS-1", url: "https://linear.app/rows/issue/ROWS-1", title: "Fix", status: "In Progress", completed: false,
      prUrls: Array.from({ length: 50 }, (_, index) => `https://github.com/rowshr/rows-backend/pull/${index + 1}`),
    }] });
    expect(lookedUp).toHaveLength(40);
    expect(result.hotfix_tickets[0].prs).toEqual([]);
  });

  it("asks for seven connections per PR, with no nested thread comments", () => {
    expect(GH_QUERY).toMatch(/\bstate mergedAt\b/);
    expect(GH_QUERY).toMatch(/\bcreatedAt\b/);
    expect(GH_QUERY).toMatch(/\bheadRefOid\b/);
    expect(GH_QUERY).toMatch(/reviewThreads\(last: 100\) \{ totalCount nodes \{ id isResolved \} \}/);
    expect(GH_QUERY).toMatch(/labels\(first: 100\)/);
    expect(GH_QUERY).toMatch(/contexts\(first: 1\)/);
    expect(GH_QUERY).toContain("reviewRequests(first: 10) { nodes { requestedReviewer { __typename ... on User { login } } } }");
    expect(GH_QUERY).toContain("latestReviews(first: 20) { nodes { author { login __typename } state submittedAt commit { oid } body } }");
    expect(GH_QUERY).toContain("latestOpinionatedReviews(first: 20) { nodes { author { login __typename } state submittedAt commit { oid } } }");
    expect(GH_QUERY).toContain("totalCommentsCount");
    for (const gone of ["reviews", "timelineItems", "comments", "pushedDate", "mergeable", "isDraft", "changedFiles", "nameWithOwner", "isOutdated"]) {
      expect(GH_QUERY).not.toMatch(new RegExp(`\\b${gone}\\b`));
    }
    expect(GH_QUERY.match(/\bbody\b/g)).toHaveLength(1);
    const firsts = [...GH_QUERY.matchAll(/\b(?:first|last): (\d+)/g)].map((m) => Number(m[1]));
    expect(firsts).toEqual([25, 100, 10, 20, 20, 100, 1, 1]);
    expect(1 + 25 * 7).toBe(176);
    expect(PAGE_COST).toBe(2);
  });

  it("recovers #1986's standing change request and its 29th thread", async () => {
    const calls: string[] = [];
    const r = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      calls.push(args[3]);
      return calls.length === 1
        ? JSON.stringify({ data: {
            viewer: fixture.viewer,
            search: { nodes: [fixture.pullRequest], pageInfo: { hasNextPage: false } },
            rateLimit: { cost: 2, remaining: 2359 },
          } })
        : JSON.stringify({ data: { nodes: fixture.threadNodes, rateLimit: { cost: 2, remaining: 2357 } } });
    });
    expect(fixture.pullRequest.reviewThreads.nodes).toHaveLength(29);
    expect(calls).toHaveLength(2);
    const first = fixture.threadNodes[0].comments.nodes[0];
    expect(first.databaseId).toBe(4713451142);
    expect(calls[1]).toContain(`nodes(ids: ["${fixture.threadNodes[0].id}"])`);
    expect(r.rate_limit).toMatchObject({ cost: 7, remaining: 2357, pages: 2 });
    const [pr] = r.prs;
    expect(pr.head_oid).toBe(fixture.pullRequest.headRefOid);
    expect(pr.reviewers).toEqual(expect.arrayContaining([
      { login: "example-user-1", state: "CHANGES_REQUESTED", at: "2026-11-25T22:19:46Z", commit: "05e27559", on_head: false, requested: true },
      { login: "example-user-2", state: "COMMENTED", at: "2026-11-26T21:20:37Z", commit: "4da8ec89", on_head: true, requested: false },
      { login: "example-user-3", state: "APPROVED", at: "2026-11-26T19:56:12Z", commit: "4da8ec89", on_head: true, requested: false },
    ]));
    expect(pr.reviewers).toHaveLength(3);
    expect(pr).toMatchObject({ comments: 87, unresolved_count: 1, unresolved_more: false, unresolved: [
      { author: "example-user-2", body: first.body, path: first.path, url: first.url },
    ] });
    expect(openReasons(pr)).toEqual(["changes requested by example-user-1 · re-review requested", "1 open thread"]);
  });

  it("batches validated open IDs across all pages at 100, stops at five batches and sums actual costs", async () => {
    const batches: string[][] = [];
    const prs = Array.from({ length: 6 }, (_, i) => node({
      number: i + 1,
      url: `https://github.com/ROWSHR/r/pull/${i + 1}`,
      reviewThreads: { totalCount: 100, nodes: Array.from({ length: 100 }, (_, j) =>
        ({ id: `thread_${i}_${j}`, isResolved: i === 0 && j === 0 })) },
    }));
    prs[0].reviewThreads.nodes[1].id = 'unsafe"}';
    const r = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      if (args.includes(`q=${SEARCH_QUERY}`)) {
        return args.includes("cursor=c1") ? page(prs.slice(3), false, null) : page(prs.slice(0, 3), true, "c1");
      }
      const ids: string[] = JSON.parse(args[3].match(/nodes\(ids: (\[[^\]]*\])/)![1]);
      expect(batches.length).toBeLessThan(5);
      batches.push(ids);
      expect(args[3]).toContain("id comments(first: 1) { nodes { author { login __typename } path body url createdAt } }");
      return JSON.stringify({ data: {
        rateLimit: { cost: 2, remaining: 4000 - batches.length * 2, limit: 5000, resetAt: "later" },
        nodes: ids.map((id) => ({ id, comments: { nodes: [{ author: { login: "ari" }, body: id }] } })),
      } });
    });
    expect(batches.map((b) => b.length)).toEqual([100, 100, 100, 100, 100]);
    expect(batches.flat().slice(0, 2)).toEqual(["thread_0_2", "thread_0_3"]);
    expect(batches.flat().at(-1)).toBe("thread_5_1");
    expect(r.rate_limit).toEqual({ cost: 15, remaining: 3990, limit: 5000, resetAt: "later", pages: 3 });
    expect(r.prs.map((p) => [p.unresolved_count, p.unresolved_more])).toEqual([
      [98, true], [100, false], [100, false], [100, false], [100, false], [2, true],
    ]);
  });

  it("uses a smaller final batch with the remaining open IDs", async () => {
    const batches: number[] = [];
    let pages = 0;
    const r = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      if (args.includes(`q=${SEARCH_QUERY}`)) {
        const length = pages++ === 0 ? 100 : 1;
        return page([node({ number: pages, url: `https://github.com/ROWSHR/r/pull/${pages}`, reviewThreads: {
          nodes: Array.from({ length }, (_, i) => ({ id: `thread_${pages}_${i}`, isResolved: false })),
        } })], pages === 1, "c");
      }
      const ids: string[] = JSON.parse(args[3].match(/nodes\(ids: (\[[^\]]*\])/)![1]);
      batches.push(ids.length);
      return JSON.stringify({ data: {
        rateLimit: { cost: 1, remaining: 4000 - batches.length },
        nodes: ids.map((id) => ({ id, comments: { nodes: [] } })),
      } });
    });
    expect(batches).toEqual([100, 1]);
    expect(r.rate_limit).toMatchObject({ cost: 7, remaining: 3998, pages: 3 });
    expect(r.prs.every((p) => !p.unresolved_more)).toBe(true);
  });

  it(`limits the involves search to ${MAX_PAGES} pages and reads hotfixes through the final cursor`, async () => {
    let involvedPages = 0;
    let hotfixPages = 0;
    const r = await fetchPrs(async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([node({ number: ++involvedPages })], true, `c${involvedPages}`);
      hotfixPages++;
      return page([], hotfixPages <= MAX_PAGES, `h${hotfixPages}`);
    });
    expect(involvedPages).toBe(MAX_PAGES);
    expect(hotfixPages).toBe(MAX_PAGES + 1);
    expect(r.rate_limit.pages).toBe(involvedPages + hotfixPages);
    expect(r.prs).toHaveLength(MAX_PAGES);
  });

  it("throws the first GraphQL error when there is no data", async () => {
    await expect(fetchPrs(async () => JSON.stringify({ errors: [{ message: "Something went wrong\nmore" }] }))).rejects.toThrow("GitHub GraphQL: Something went wrong");
  });
});

describe("errText", () => {
  it("keeps the first line and blanks token-shaped text", () => {
    expect(errText(new Error("bad credentials ghp_abcDEF123456 for you\nsecond line"))).toBe("bad credentials [token] for you");
  });
});

describe("fetchLinearHotfixIds", () => {
  it("skips the network without a key", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await fetchLinearHotfixIds({ fetchImpl })).toEqual(new Set());
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches up to five pages and retains only qualifying hotfix IDs in uppercase", async () => {
    const issue = (identifier: string, label: string, type = "started") => ({ identifier, state: { type }, labels: { nodes: [{ name: label }] } });
    const cursors: (string | null)[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      expect(url).toBe("https://api.linear.app/graphql");
      expect(init?.headers).toMatchObject({ Authorization: "test-key" });
      expect(String(init?.body)).not.toMatch(/mutation/i);
      const { query, variables } = JSON.parse(String(init?.body));
      expect(query).toMatch(/^query /);
      expect(query).toContain('labels: { some: { name: { containsIgnoreCase: "hot" } } }');
      expect(query).toContain('state: { type: { nin: ["completed", "canceled"] } }');
      expect(query).toContain("issues(first: 100, after: $cursor");
      expect(query).toContain("completedAt: { gt: $completedAfter }");
      expect(variables.completedAfter).toBe("2026-09-01T12:00:00.000Z");
      cursors.push(variables.cursor);
      const i = cursors.length;
      return Response.json({ data: { issues: {
        pageInfo: { hasNextPage: true, endCursor: `c${i}` },
        nodes: [issue(`rows-${i}`, "hot fix 🌶️"), issue("ROWS-99", "Hot"), issue("ROWS-98", "Hotfix", "completed"), issue("ROWS-97", "Hotfix", "canceled")],
      } } });
    };
    expect(await fetchLinearHotfixIds({
      apiKey: "test-key", fetchImpl, now: () => new Date("2026-11-30T12:00:00Z"),
    })).toEqual(new Set(["ROWS-1", "ROWS-2", "ROWS-3", "ROWS-4", "ROWS-5"]));
    expect(cursors).toEqual([null, "c1", "c2", "c3", "c4"]);
  });

  it("returns status names and normalized, unique Rows PR attachments for recently completed issues", async () => {
    const url = "https://linear.app/rows/issue/ROWS-1";
    const backend = "https://github.com/rowshr/rows-backend/pull/12";
    const frontend = "https://github.com/rowshr/rows-frontend/pull/34";
    const fetchImpl: typeof fetch = async (_url, init) => {
      expect(String(init?.body)).not.toMatch(/mutation/i);
      const { query } = JSON.parse(String(init?.body));
      expect(query).toMatch(/^query /);
      expect(query).toContain("state { name type }");
      expect(query).toContain("attachments(first: 50) { nodes { url sourceType } }");
      return Response.json({ data: { issues: {
        pageInfo: { hasNextPage: false },
        nodes: [{
          identifier: "rows-1", url, title: "Hotfix issue", completedAt: "2026-11-29T12:00:00Z",
          state: { name: "Shipped", type: "completed" }, labels: { nodes: [{ name: "HOT-FIX" }] },
          attachments: { nodes: [
            { url: "https://GitHub.com/ROWSHR/rows-backend/pull/12/?x=1#note", sourceType: "github" },
            { url: backend }, { url: frontend },
            { url: "https://github.com/ROWSHR/rows-frontend/issues/3" },
            { url: "https://github.com/other/rows-frontend/pull/3" },
            { url: "https://github.com/ROWSHR/crm/pull/3" },
            { url: "https://github.com.evil.test/ROWSHR/rows-backend/pull/12" },
            null,
          ] },
        }],
      } } });
    };
    expect(await fetchLinearHotfixTickets({
      apiKey: "test-key", fetchImpl, now: () => new Date("2026-11-30T12:00:00Z"),
    })).toEqual([{ id: "ROWS-1", url, title: "Hotfix issue", status: "Shipped", completed: true, prUrls: [backend, frontend] }]);
  });
});

describe("createPrFeed", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.unstubAllEnvs();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const clock = (iso = "2026-11-26T12:00:00.000Z") => {
    let t = Date.parse(iso);
    return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
  };

  it.each([
    { name: "an active ticket without a release PR", keep: true },
    { name: "a recently completed ticket", issueState: "completed", keep: true },
    { name: "a canceled ticket", issueState: "canceled", keep: false },
    { name: "a ticket completed over 90 days ago", issueState: "completed", completedAt: "2026-08-31T12:00:00Z", keep: false },
    { name: "Linear disabled", disabled: true, keep: false },
    { name: "a ticket with no PR", noPr: true, keep: false },
    { name: "a PR into a hotfix base", base: "main", keep: false },
    { name: "an open dev PR for the same ticket", related: { state: "OPEN", baseRefName: "dev" }, keep: true, open: true },
    { name: "an open master PR for the same ticket in the other repo", related: { state: "OPEN", baseRefName: "master" }, keep: false, open: true },
    { name: "a merged release-v1 PR for the same ticket in the other repo", related: { state: "MERGED", baseRefName: "release-v1" }, keep: false },
    { name: "a closed unmerged master PR for the same ticket", related: { state: "CLOSED", baseRefName: "master" }, keep: true },
    { name: "a later open release PR", release: { state: "OPEN" }, keep: false },
    { name: "a later merged release PR", release: { state: "MERGED" }, keep: false },
    { name: "an earlier release PR", release: { state: "OPEN", createdAt: "2026-11-28T12:00:00Z" }, keep: true },
    { name: "a release PR created at the merge time", release: { state: "OPEN", createdAt: "2026-11-29T12:00:00Z" }, keep: true },
    { name: "a later closed unmerged release PR", release: { state: "CLOSED" }, keep: true },
    { name: "a later main PR with an ordinary head", release: { state: "OPEN", headRefName: "feature-x" }, keep: true },
    { name: "a later release PR in the other repo", release: { state: "OPEN", repository: { name: "rows-frontend" } }, keep: true },
  ])("handles $name", async ({ keep, issueState, completedAt, disabled, base, related, release, open, noPr }) => {
    const backend = "rows-backend";
    const frontend = "rows-frontend";
    const merged = node({
      number: 1, repository: { name: backend }, url: `https://github.com/ROWSHR/${backend}/pull/1`,
      title: "Fix [rows-101]", baseRefName: base ?? "dev", state: "MERGED", mergedAt: "2026-11-29T12:00:00Z",
    });
    const relatedRepo = related?.baseRefName === "dev" ? backend : frontend;
    const relatedPr = node({
      number: 2, repository: { name: relatedRepo }, url: `https://github.com/ROWSHR/${relatedRepo}/pull/2`,
      title: "Further work on ROWS-101", ...related,
    });
    const releasePr = node({
      number: 3, repository: { name: backend }, title: "Release X",
      baseRefName: "main", headRefName: "release-x", createdAt: "2026-11-30T09:00:00Z", ...release,
    });
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      const q = args.find((arg) => arg.startsWith("q=")) ?? "";
      if (release && q.includes(`repo:ROWSHR/${releasePr.repository.name} is:pr base:main`)) return page([releasePr], false, null);
      if (!q.includes("ROWS-101")) return page([], false, null);
      const prs = [];
      if (!noPr && q.includes(backend)) prs.push(merged, merged);
      if (related && q.includes(relatedRepo)) prs.push(relatedPr);
      return page(prs, false, null);
    };
    const ticket = { id: "ROWS-101", url: "https://linear.app/rows/issue/ROWS-101", title: "Hotfix issue" };
    const linearFetch = vi.fn<typeof fetch>(async () => Response.json({ data: { issues: {
      pageInfo: { hasNextPage: false },
      nodes: [{
        identifier: ticket.id, url: ticket.url, title: ticket.title, labels: { nodes: [{ name: "hot fix 🌶️" }] },
        state: { type: issueState ?? "started" }, completedAt: completedAt ?? "2026-11-29T12:00:00Z",
      }],
    } } }));
    const key = "lin_api_test_merged_secret";
    dir = mkdtempSync(join(tmpdir(), "ab-merged-hotfix-"));
    const cacheFile = join(dir, ".pr-feed.json");
    const lines: string[] = [];
    const source = createPrFeed({
      gh, linearFetch, linearApiKey: () => disabled ? undefined : key,
      now: () => new Date("2026-11-30T12:00:00Z"), cacheFile, log: (line) => lines.push(line),
    });
    expect(await source.tick()).toBe("ok");
    const { prs, hotfix_tickets } = source.current().feed;
    const restored = createPrFeed({ cacheFile });
    expect(restored.current().feed.hotfix_tickets).toEqual(hotfix_tickets);
    expect(restored.current().json).toBe(source.current().json);
    expect(prs.filter((pr) => pr.state === "MERGED")).toMatchObject(keep ? [{
      number: merged.number, involves: false, linear_hotfix: true, merged_hotfix: true, state: "MERGED",
      merged_at: merged.mergedAt, ticket,
    }] : []);
    expect(prs.filter((pr) => pr.state === "OPEN")).toMatchObject(open ? [{
      number: relatedPr.number, linear_hotfix: true, ticket,
    }] : []);
    expect(linearFetch).toHaveBeenCalledTimes(disabled ? 0 : 1);
    expect(readFileSync(cacheFile, "utf8")).not.toContain(key);
    expect(lines.join("\n")).not.toContain(key);
  });

  it("ignores the process Linear key without a getter", async () => {
    vi.stubEnv("LINEAR_API_KEY", "lin_api_env_test_secret");
    const linearFetch = vi.fn<typeof fetch>();
    const source = createPrFeed({
      gh: async (args) => isRepoQuery(args) ? repoPage() : page([], false, null),
      linearFetch,
      log: () => {},
    });
    expect(await source.tick()).toBe("ok");
    expect(linearFetch).not.toHaveBeenCalled();
    expect(source.current().feed.linear).toEqual({ enabled: false });
  });

  it("reads the Linear key again on each run without persisting or logging it", async () => {
    const lines: string[] = [];
    dir = mkdtempSync(join(tmpdir(), "ab-linear-"));
    const cacheFile = join(dir, ".pr-feed.json");
    const key = "lin_api_runtime_test_secret";
    let currentKey: string | undefined;
    const linearFetch = vi.fn<typeof fetch>(async () => Response.json({
      data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } },
    }));
    const source = createPrFeed({
      gh: async (args) => isRepoQuery(args) ? repoPage() : page([], false, null),
      linearApiKey: () => currentKey,
      linearFetch, cacheFile, log: (line) => lines.push(line),
    });
    expect(await source.tick()).toBe("ok");
    expect(linearFetch).not.toHaveBeenCalled();
    expect(source.current().feed.linear).toEqual({ enabled: false });

    currentKey = key;
    expect(await source.tick()).toBe("ok");
    expect(linearFetch).toHaveBeenCalledTimes(1);
    expect(linearFetch).toHaveBeenCalledWith("https://api.linear.app/graphql", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: key }),
    }));
    expect(source.current().feed.linear).toEqual({ enabled: true, ids: 0 });
    for (const output of [source.current().json, readFileSync(cacheFile, "utf8"), ...lines]) expect(output).not.toContain(key);
  });

  it.each(["transport", "GraphQL"])("keeps the GitHub feed running after a Linear %s error without leaking credentials", async (kind) => {
    const key = "lin_api_test_secret";
    const lines: string[] = [];
    dir = mkdtempSync(join(tmpdir(), "ab-linear-"));
    const cacheFile = join(dir, ".pr-feed.json");
    const linearFetch = vi.fn<typeof fetch>(async () => {
      const message = `Authorization: ${key}\nprivate headers`;
      if (kind === "transport") throw new Error(message);
      return Response.json({ errors: [{ message }] });
    });
    const source = createPrFeed({
      gh: async (args) => isRepoQuery(args) ? repoPage() : page([node()], false, null),
      linearApiKey: () => key, linearFetch, cacheFile, log: (line) => lines.push(line),
    });
    expect(await source.tick()).toBe("ok");
    expect(linearFetch).toHaveBeenCalledTimes(1);
    expect(source.current().feed).toMatchObject({ github: { ok: true }, prs: [{ number: 2070 }], linear: { enabled: true, error: expect.any(String) } });
    expect(lines.filter((line) => line.startsWith("pr-feed: Linear"))).toHaveLength(1);
    for (const output of [source.current().json, readFileSync(cacheFile, "utf8"), ...lines]) {
      expect(output).not.toContain(key);
      expect(output).not.toContain("Authorization");
      expect(output).not.toContain("private headers");
    }
  });

  it("reloads pins on every run, keeps open pins once, and skips closed and merged pins", async () => {
    dir = mkdtempSync(join(tmpdir(), "ab-pins-"));
    const pinsFile = join(dir, HOTFIX_PINS_FILE);
    const pin = (number: number, state: string, baseRefName = "dev") => node({
      url: `https://github.com/ROWSHR/rows-backend/pull/${number}`,
      number, state, baseRefName, repository: { name: "rows-backend" }, author: { login: "someone-else" },
    });
    const dev = pin(1844, "OPEN");
    const payroll = pin(1845, "OPEN", "payroll");
    const closed = pin(1846, "CLOSED", "main");
    const merged = pin(1847, "MERGED");
    const pins = [dev, payroll, closed, merged];
    const urls = JSON.stringify(pins.map((pr) => pr.url));
    writeFileSync(pinsFile, urls);
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([payroll, closed], false, null);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      expect(args).toEqual(expect.arrayContaining(["owner=ROWSHR", "repo=rows-backend"]));
      expect(args[3]).toMatch(/pullRequest\(number: \$number\) \{\s+state mergedAt/);
      const pr = pins.find((pr) => args.includes(`number=${pr.number}`));
      expect(pr).toBeDefined();
      return JSON.stringify({ data: { repository: { pullRequest: pr }, rateLimit: { cost: 1, remaining: 3994 } } });
    };
    const feed = createPrFeed({ gh, pinsFile, log: () => {} });
    expect(await feed.tick()).toBe("ok");
    expect(feed.current().feed.prs).toHaveLength(2);
    expect(feed.current().feed.prs).toEqual(expect.arrayContaining([
      expect.objectContaining({ number: 1844, base: "dev", involves: false, pinned_hotfix: true }),
      expect.objectContaining({ number: 1845, base: "payroll", involves: true, pinned_hotfix: true }),
    ]));
    expect(feed.current().feed.rate_limit).toMatchObject({ cost: 8, remaining: 3994 });
    expect(feed.current().feed.closed_hotfix_pins).toEqual([closed.url, merged.url]);
    expect(readFileSync(pinsFile, "utf8")).toBe(urls);

    for (const invalid of ["{", "[]"]) {
      writeFileSync(pinsFile, invalid);
      expect(await feed.tick()).toBe("ok");
      expect(feed.current().feed.prs.some((pr) => pr.pinned_hotfix)).toBe(false);
      expect(feed.current().feed.closed_hotfix_pins).toBeUndefined();
    }
  });

  it("looks up every board row the searches did not return and drops the merged and closed ones (#1525)", async () => {
    const fe = (number: number, state: string) => node({
      url: `https://github.com/ROWSHR/rows-frontend/pull/${number}`,
      number, state, baseRefName: "dev", repository: { name: "rows-frontend" }, author: { login: "someone-else" },
    });
    const listed = fe(1600, "OPEN"), merged = fe(1525, "MERGED"), closed = fe(1526, "CLOSED"), open = fe(1947, "OPEN");
    const byNumber = [listed, merged, closed, open];
    const looked: string[] = [];
    let broken = false;
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${SEARCH_QUERY}`)) return page([listed], false, null);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
      const number = byNumber.find((pr) => args.includes(`number=${pr.number}`))!.number;
      looked.push(String(number));
      if (broken && number === 1525) throw new Error("gh: network down");
      return JSON.stringify({ data: { repository: { pullRequest: byNumber.find((pr) => pr.number === number) }, rateLimit: { cost: 1, remaining: 3994 } } });
    };
    const rows = byNumber.map((pr) => pr.url);
    const feed = createPrFeed({ gh, boardLinks: () => rows, log: () => {} });
    expect(await feed.tick()).toBe("ok");
    expect(looked.sort()).toEqual(["1525", "1526", "1947"]);
    expect(feed.current().feed.closed_hotfix_pins).toEqual([merged.url, closed.url]);

    // Known closed rows are final: the next run looks up only the open row, so a broken lookup of #1525 never happens.
    broken = true;
    looked.length = 0;
    expect(await feed.tick()).toBe("ok");
    expect(looked).toEqual(["1947"]);
    expect(feed.current().feed.closed_hotfix_pins).toEqual([merged.url, closed.url]);
  });

  it("stops the board row lookups at the first rate-limit error and keeps the known closed rows", async () => {
    const url = (n: number) => `https://github.com/ROWSHR/rows-frontend/pull/${n}`;
    const calls: string[] = [];
    const gh: Gh = async (args) => {
      calls.push(args.find((a) => a.startsWith("number="))!);
      throw new Error("GraphQL: API rate limit already exceeded for user ID 1320941.");
    };
    const links = [url(1), url(2), url(3)];
    expect(await fetchClosedBoardLinks(gh, links, new Set(), [url(3)])).toEqual([url(3)]);
    expect(calls).toEqual(["number=1"]);
  });

  it("logs one ok line, persists the good feed atomically and serves it to subscribers", async () => {
    dir = mkdtempSync(join(tmpdir(), "ab-feed-"));
    const cacheFile = join(dir, ".pr-feed.json");
    const lines: string[] = [];
    const c = clock();
    const linearFetch = vi.fn<typeof fetch>();
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${TIER3_SEARCH_QUERY}`)) return page([tier3Node()], false, null, { cost: 2, remaining: 3995 });
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null, { cost: 1, remaining: 3997 });
      return args.includes("cursor=c1")
        ? page([node({ number: 2, url: "https://github.com/ROWSHR/a/pull/2" })], false, null)
        : page([node()], true, "c1");
    };
    const feed = createPrFeed({ gh, linearFetch, now: c.now, log: (l) => lines.push(l), cacheFile });
    expect(feed.current().feed).toEqual(emptyFeed());
    const seen: PrFeed[] = [];
    feed.subscribe((s) => seen.push(s.feed));
    expect(await feed.tick()).toBe("ok");
    expect(linearFetch).not.toHaveBeenCalled();
    expect(lines).toEqual(["pr-feed: ok prs=2 pages=4 cost=7 remaining=3995"]);
    expect(seen).toHaveLength(1);
    const f = feed.current().feed;
    expect(f.tier3_reviews?.map(({ number }) => number)).toEqual([2070]);
    expect(f.linear).toEqual({ enabled: false });
    expect(f).toMatchObject({ fetched_at: "2026-11-26T12:00:00.000Z", github: { ok: true, login: "zed", error: null, last_ok: "2026-11-26T12:00:00.000Z" }, rate_limit: { cost: 7, pages: 4 } });
    expect(feed.current().json).toBe(JSON.stringify(f));
    expect(JSON.parse(readFileSync(cacheFile, "utf8"))).toEqual(f);

    // A new server starts from the cache file.
    const again = createPrFeed({ gh: async () => { throw new Error("not called"); }, cacheFile });
    expect(again.current().feed).toEqual(f);
    expect(f.prs[0].created_at).toBe("2026-11-20T08:30:00Z");
    // An older cache file, written before created_at, still loads.
    const older = { ...f, prs: f.prs.map(({ created_at: _, ...p }) => p) };
    writeFileSync(cacheFile, JSON.stringify(older));
    expect(createPrFeed({ cacheFile }).current().feed).toEqual(older);
    // A bad cache file is ignored.
    writeFileSync(cacheFile, "{nope");
    expect(createPrFeed({ cacheFile }).current().feed).toEqual(emptyFeed());
  });

  it("keeps the last Tier 3 reviews on a Tier 3 error and can run again immediately", async () => {
    const lines: string[] = [];
    let failed = false;
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${TIER3_SEARCH_QUERY}`)) {
        if (failed) throw new Error("temporary Tier 3 failure\nadditional detail");
        return page([tier3Node()], false, null);
      }
      return page([node({ title: failed ? "Fresh primary results" : "Original primary results" })], false, null);
    };
    const source = createPrFeed({ gh, log: (line) => lines.push(line), now: clock().now });
    expect(await source.tick()).toBe("ok");
    const previous = source.current().feed.tier3_reviews;
    expect(previous).toHaveLength(1);
    failed = true;
    expect(await source.tick()).toBe("ok");
    const updated = source.current().feed;
    expect(updated.github).toMatchObject({ ok: true, error: null });
    expect(updated.prs[0].title).toBe("Fresh primary results");
    expect(updated.tier3_reviews).toEqual(previous);
    expect(updated.tier3_error).toBe("temporary Tier 3 failure");
    expect(lines).toContain("pr-feed: Tier 3 temporary Tier 3 failure");
    failed = false;
    expect(await source.tick()).toBe("ok");
    expect(source.current().feed.tier3_error).toBeUndefined();
  });

  it("on error keeps the last good prs, sets github.error and backs off 2, 4, 8, 16, 30, 30 minutes; a good run resets it", async () => {
    const lines: string[] = [];
    const c = clock();
    let fail = false;
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (fail) throw new Error("HTTP 502: Bad Gateway (https://api.github.com/graphql)\nsecond line");
      return page([node()], false, null);
    };
    const feed = createPrFeed({ gh, now: c.now, log: (l) => lines.push(l) });
    await feed.tick();
    const good = feed.current().feed;
    fail = true;
    expect(await feed.tick()).toBe("error");
    expect(lines.at(-1)).toBe("pr-feed: error HTTP 502: Bad Gateway (https://api.github.com/graphql)");
    const bad = feed.current().feed;
    expect(bad.prs).toEqual(good.prs);
    expect(bad.rate_limit).toEqual(good.rate_limit);
    expect(bad.github).toEqual({ ok: false, login: "zed", error: "HTTP 502: Bad Gateway (https://api.github.com/graphql)", last_ok: good.github.last_ok });

    const waits = [];
    for (const ms of BACKOFF_MS.concat(BACKOFF_MS.at(-1)!)) {
      c.advance(ms - 1000);
      expect(await feed.tick()).toBe("backoff");
      c.advance(1000);
      expect(await feed.tick()).toBe("error");
      waits.push(ms / 60_000);
    }
    expect(waits).toEqual([2, 4, 8, 16, 30, 30]);
    fail = false;
    c.advance(30 * 60_000);
    expect(await feed.tick()).toBe("ok");
    expect(feed.current().feed.github).toMatchObject({ ok: true, error: null });
    expect(await feed.tick()).toBe("ok");
  });

  it("keeps the last good feed and backs off when the thread lookup fails", async () => {
    const c = clock();
    let fail = false;
    const source = createPrFeed({
      now: c.now,
      log: () => {},
      gh: async (args) => {
        if (isRepoQuery(args)) return repoPage();
        if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`)) return page([], false, null);
        if (args.includes(`q=${SEARCH_QUERY}`)) {
          return page([node({ title: fail ? "New title" : "Last good title", reviewThreads: { nodes: [{ id: "thread_1", isResolved: false }] } })], false, null);
        }
        const data = { nodes: [{ id: "thread_1", comments: { nodes: [{ author: { login: "ari" }, body: "Keep this" }] } }], rateLimit: { cost: 2, remaining: 3998 } };
        return JSON.stringify(fail ? { data, errors: [{ message: "Thread lookup failed" }] } : { data });
      },
    });
    expect(await source.tick()).toBe("ok");
    const good = source.current().feed;
    expect(good.prs[0].unresolved_count).toBe(1);
    fail = true;
    expect(await source.tick()).toBe("error");
    expect(source.current().feed).toMatchObject({
      prs: good.prs, rate_limit: good.rate_limit,
      github: { ok: false, last_ok: good.github.last_ok, error: "GitHub GraphQL review threads: Thread lookup failed" },
    });
    expect(await source.tick()).toBe("backoff");
  });

  it("skips a tick while one is in flight", async () => {
    let release!: () => void;
    let calls = 0;
    const gh: Gh = async (args) => {
      if (isRepoQuery(args)) return repoPage();
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`) || args.includes(`q=${TIER3_SEARCH_QUERY}`)) return page([], false, null);
      calls++;
      return new Promise((resolve) => (release = () => resolve(page([node()], false, null))));
    };
    const feed = createPrFeed({ gh, log: () => {} });
    const first = feed.tick();
    expect(await feed.tick()).toBe("busy");
    release();
    expect(await first).toBe("ok");
    expect(calls).toBe(1);
  });

  it(`skips until resetAt while fewer than ${LOW_QUOTA} points remain`, async () => {
    const c = clock("2026-11-26T12:00:00.000Z");
    let calls = 0;
    const rate = { cost: 1, remaining: LOW_QUOTA - 1, limit: 5000, resetAt: "2026-11-26T12:30:00Z" };
    const gh: Gh = async (args) => isRepoQuery(args) ? repoPage(undefined, rate) : (calls++, page([node()], false, null, rate));
    const feed = createPrFeed({ gh, now: c.now, log: () => {} });
    expect(await feed.tick()).toBe("ok");
    c.advance(20 * 60_000);
    expect(await feed.tick()).toBe("quota");
    c.advance(10 * 60_000);
    expect(await feed.tick()).toBe("ok");
    expect(calls).toBe(6);
  });

  it(`under ${SLOW_QUOTA} points runs at most every 6 minutes until resetAt; at ${SLOW_QUOTA} or more every tick runs`, async () => {
    const c = clock("2026-11-26T12:00:00.000Z");
    let remaining = SLOW_QUOTA - 1;
    let resetAt = "2026-11-26T12:20:00Z";
    let calls = 0;
    const gh: Gh = async (args) => {
      const rate = { cost: 4, remaining, limit: 5000, resetAt };
      return isRepoQuery(args) ? repoPage(undefined, rate) : (calls++, page([node()], false, null, rate));
    };
    const feed = createPrFeed({ gh, now: c.now, log: () => {} });
    expect(await feed.tick()).toBe("ok");
    expect(SLOW_INTERVAL_MS).toBe(6 * 60_000);
    c.advance(2 * 60_000);
    expect(await feed.tick()).toBe("slow");
    c.advance(4 * 60_000 - 1);
    expect(await feed.tick()).toBe("slow");
    c.advance(1);
    expect(await feed.tick()).toBe("ok");
    expect(calls).toBe(6);
    // Past resetAt (12:20) the quota is full again: no stretch.
    c.advance(15 * 60_000);
    expect(await feed.tick()).toBe("ok");
    c.advance(1000);
    // Before resetAt again, but with SLOW_QUOTA points left.
    resetAt = "2026-11-26T13:20:00Z";
    remaining = SLOW_QUOTA;
    expect(await feed.tick()).toBe("ok");
    c.advance(1000);
    expect(await feed.tick()).toBe("ok");
    expect(calls).toBe(15);
  });

  it("start waits out the stretched interval instead of ticking every interval", async () => {
    let calls = 0;
    const resetAt = new Date(Date.now() + 3_600_000).toISOString();
    const rate = { cost: 4, remaining: SLOW_QUOTA - 1, limit: 5000, resetAt };
    const feed = createPrFeed({
      gh: async (args) => isRepoQuery(args) ? repoPage(undefined, rate) : (calls++, page([], false, null, rate)),
      log: () => {},
    });
    feed.start(20);
    await new Promise((r) => setTimeout(r, 120));
    feed.close();
    expect(calls).toBe(3);
  });

  it("refresh: off until started, skipped while in flight, within 60 s of the last start, or under the quota guard", async () => {
    const c = clock("2026-11-26T12:00:00.000Z");
    let release: (() => void) | undefined;
    let remaining = 4000;
    let calls = 0;
    const gh: Gh = async (args) => {
      const rate = { cost: 1, remaining, limit: 5000, resetAt: "2026-11-26T13:00:00Z" };
      if (isRepoQuery(args)) return repoPage(undefined, rate);
      if (args.includes(`q=${HOTFIX_SEARCH_QUERY}`) || args.includes(`q=${TIER3_SEARCH_QUERY}`)) return page([], false, null, rate);
      calls++;
      return new Promise((resolve) => (release = () => resolve(page([node()], false, null, { cost: 5, remaining, limit: 5000, resetAt: "2026-11-26T13:00:00Z" }))));
    };
    const settle = async () => {
      release?.();
      release = undefined;
      for (let i = 0; i < 15; i++) await Promise.resolve();
    };
    const feed = createPrFeed({ gh, now: c.now, log: () => {} });
    expect(feed.refresh()).toEqual({ started: false, reason: "off" });
    expect(calls).toBe(0);
    feed.start(3_600_000);
    expect(calls).toBe(1);
    expect(feed.refresh()).toEqual({ started: false, reason: "in-flight" });
    await settle();
    expect(REFRESH_MIN_MS).toBe(60_000);
    c.advance(59_999);
    expect(feed.refresh()).toEqual({ started: false, reason: "debounced" });
    c.advance(1);
    expect(feed.refresh()).toEqual({ started: true });
    expect(calls).toBe(2);
    remaining = SLOW_QUOTA - 1;
    await settle();
    c.advance(REFRESH_MIN_MS);
    // Under SLOW_QUOTA a run waits 6 minutes after the last one.
    expect(feed.refresh()).toEqual({ started: false, reason: "quota" });
    expect(calls).toBe(2);
    c.advance(SLOW_INTERVAL_MS);
    expect(feed.refresh()).toEqual({ started: true });
    expect(calls).toBe(3);
    await settle();
    feed.close();
  });

  it("start runs at once and then on the interval", async () => {
    let calls = 0;
    const feed = createPrFeed({ gh: async (args) => isRepoQuery(args) ? repoPage() : (calls++, page([], false, null)), log: () => {} });
    feed.start(30);
    await new Promise((r) => setTimeout(r, 100));
    feed.close();
    expect(calls).toBeGreaterThanOrEqual(2);
    const after = calls;
    await new Promise((r) => setTimeout(r, 80));
    expect(calls).toBe(after);
  });
});

describe("isPrFeed", () => {
  it("accepts a feed and refuses other shapes", () => {
    expect(isPrFeed(emptyFeed())).toBe(true);
    expect(isPrFeed({ ...emptyFeed(), prs: [normalizePr(node(), "zed")] })).toBe(true);
    expect(isPrFeed({ ...emptyFeed(), prs: [{ link: 1 }] })).toBe(false);
    expect(isPrFeed({ prs: [] })).toBe(false);
    expect(isPrFeed(null)).toBe(false);
  });

  it("accepts caches without the Tier 3 fields and validates them when present", async () => {
    const { prs: [pr] } = await fetchTier3(async () => page([tier3Node()], false, null), "zedatrix");
    const old = emptyFeed();
    expect(isPrFeed(old)).toBe(true);
    expect(isPrFeed({ ...old, tier3_reviews: [pr], tier3_error: "temporary error" })).toBe(true);
    expect(isPrFeed({ ...old, tier3_reviews: [{ ...pr, cally: "stale" }] })).toBe(true);
    const { otherHumanApprovalsAtHead, otherHumanApproversAtHead, ...oldPr } = pr;
    expect([otherHumanApprovalsAtHead, otherHumanApproversAtHead]).toEqual([0, []]);
    expect(isPrFeed({ ...old, tier3_reviews: [oldPr] })).toBe(true);
    expect(isPrFeed({ ...old, tier3_reviews: {} })).toBe(false);
    expect(isPrFeed({ ...old, tier3_error: 502 })).toBe(false);
    for (const bad of [
      { link: "javascript:void(0)" }, { cally: "unknown" }, { ethan: "pending" },
      { requested: "yes" }, { checks: { passed: 1 } }, { cally_at: 123 }, { cally_commit: false },
      { ticket: { id: "ROWS-1", url: "invalid" } },
      { otherHumanApprovalsAtHead: -1 }, { otherHumanApprovalsAtHead: "2" }, { otherHumanApprovalsAtHead: 1.5 },
      { otherHumanApproversAtHead: null }, { otherHumanApproversAtHead: [1] },
    ]) {
      expect(isPrFeed({ ...old, tier3_reviews: [{ ...pr, ...bad }] })).toBe(false);
    }
  });

  it("accepts old caches and validates ticket and child shapes when hotfix_tickets is present", () => {
    const feed = emptyFeed();
    const ticket = {
      id: "ROWS-1", url: "https://linear.app/rows/issue/ROWS-1", title: "Fix", status: "In Progress", completed: false,
      prs: [{ link: "https://github.com/ROWSHR/rows-backend/pull/1", repo: "rows-backend", title: "Fix", number: 1, base: "main", state: "CLOSED" }],
    };
    expect(isPrFeed(feed)).toBe(true);
    expect(isPrFeed({ ...feed, hotfix_tickets: [ticket] })).toBe(true);
    expect(isPrFeed({ ...feed, hotfix_tickets: [{ ...ticket, status: 12 }] })).toBe(false);
    expect(isPrFeed({ ...feed, hotfix_tickets: [{ ...ticket, prs: [{ ...ticket.prs[0], state: "UNKNOWN" }] }] })).toBe(false);
  });

  it("validates optional hotfix flags and Linear status", () => {
    const feed = { ...emptyFeed(), prs: [normalizePr(node(), "zed")] };
    expect(isPrFeed({ ...feed, linear: { enabled: true, ids: 0 } })).toBe(true);
    expect(isPrFeed({ ...feed, linear: { enabled: true, error: "request failed" } })).toBe(true);
    expect(isPrFeed({ ...feed, linear: { enabled: "true" } })).toBe(false);
    expect(isPrFeed({ ...feed, linear: { enabled: true, ids: -1 } })).toBe(false);
    expect(isPrFeed({ ...feed, linear: { enabled: true, error: null } })).toBe(false);
    for (const flag of ["hotfix_label", "linear_hotfix", "merged_hotfix"]) {
      expect(isPrFeed({ ...feed, prs: [{ ...feed.prs[0], [flag]: true }] })).toBe(true);
      expect(isPrFeed({ ...feed, prs: [{ ...feed.prs[0], [flag]: "true" }] })).toBe(false);
    }
    const ticket = { id: "ROWS-101", url: "https://linear.app/rows/issue/ROWS-101" };
    const merged = { ...feed.prs[0], ticket, state: "MERGED", merged_at: "2026-11-29T12:00:00Z" };
    expect(isPrFeed({ ...feed, prs: [merged] })).toBe(true);
    expect(isPrFeed({ ...feed, prs: [{ ...merged, state: "CLOSED" }] })).toBe(false);
    expect(isPrFeed({ ...feed, prs: [{ ...merged, merged_at: 0 }] })).toBe(false);
    for (const url of ["http://linear.app/rows/issue/ROWS-101", "https://linear.app.evil.example/", "https://linear.app@evil.example/", "javascript:alert(1)"]) {
      expect(isPrFeed({ ...feed, prs: [{ ...merged, ticket: { ...ticket, url } }] })).toBe(false);
    }
  });
});
