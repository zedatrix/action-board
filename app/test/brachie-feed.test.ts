import { expect, it } from "vitest";
import { fetchTrackedPrs, trackedRefs, type Gh } from "../server/feed";
import { fetchLinearIssues } from "../server/linearIssues.mjs";
import { brachieTracked } from "../src/brachie";
import { brachieHotfixes } from "../src/data/brachie-hotfixes";
import type { TrackedPr } from "../src/feedTypes";
import { feedPr } from "./feed-pr";

const link = (repo: string, number: number) => `https://github.com/ROWSHR/${repo}/pull/${number}`;
// The tests read whatever the locked list names. Fake PR numbers start at 90000 so they never collide with a listed one.
const { release, prs, tickets } = brachieHotfixes;
const branches = (repo: string) => ["dev", release, repo === "rows-frontend" ? "main" : "master"];

it("tracks every listed PR, the originals they copy, and every ticket, against dev, the release and the repo's prod branch", () => {
  const tracked = brachieTracked();
  const wanted = prs.flatMap((p) => [p.number, ...(p.copy_of ? [p.copy_of] : [])].map((number) => `${p.repo}#${number}`));
  expect(tracked.prs.map(({ repo, number }) => `${repo}#${number}`)).toEqual([...new Set(wanted)]);
  for (const ref of tracked.prs) expect(ref.branches).toEqual(branches(ref.repo));
  expect(tracked.tickets).toEqual(tickets.map((t) => t.id));
  expect(tracked.hotfixTickets).toEqual(tickets.filter((t) => !t.payroll_tracking).map((t) => t.id));
});

it("adds hotfix-labeled PRs on a tracked hotfix ticket or a listed PR's ticket, once, and keeps them after they merge", () => {
  const repo = prs[0].repo;
  const last = prs[prs.length - 1];
  // A tracked hotfix ticket (the first listed one that is not payroll tracking, else the attached one), and a Linear
  // ticket attached to the last listed PR and to a new prod copy of it.
  const attached = "ROWS-90100";
  const ticket = tickets.find((t) => !t.payroll_tracking)?.id ?? attached;
  const tracking = tickets.find((t) => t.payroll_tracking);
  const hot = { hotfix_label: true, labels: [{ name: "hotfix", color: "d73a4a" }] };
  const at = (r: string, n: number, extra: Parameters<typeof feedPr>[1] = {}) => feedPr(n, { repo: r, link: link(r, n), ...extra });
  const prod = branches(last.repo)[2];
  const g = {
    prs: [
      at(repo, 90001, { ...hot, title: `${ticket}: Example fix`, base: release }),
      at(repo, 90002, { ...hot, title: "ROWS-9999: Unrelated fix" }),
      at(repo, 90003, { title: `${ticket}: Follow-up without the label` }),
      ...(tracking ? [at(repo, 90004, { ...hot, title: "Payroll import names", head: `example/${tracking.id.toLowerCase()}-imports` })] : []),
      at(last.repo, 90005, { ...hot, title: "Example fix, prod copy", base: prod }),
      at(last.repo, last.number, { ...hot, title: `${ticket}: Listed again` }),
    ],
    hotfix_tickets: [{ id: attached, url: "", title: "Attached", status: "In Progress", completed: false, prs: [
      { link: link(last.repo, last.number), repo: last.repo, number: last.number, title: "Listed", base: "dev", state: "MERGED" as const },
      { link: link(last.repo, 90005), repo: last.repo, number: 90005, title: "Prod copy", base: prod, state: "OPEN" as const },
    ] }],
  };
  const prev: TrackedPr[] = [{ link: link(repo, 90000), repo, number: 90000, title: "Kept", state: "MERGED",
    draft: false, base: "dev", review_decision: null, on: ["dev"], ticket }];

  const listed = brachieTracked().prs;
  const refs = trackedRefs(brachieTracked(), g, prev);
  expect(refs.slice(0, listed.length).map(({ repo, number }) => ({ repo, number })))
    .toEqual(listed.map(({ repo, number }) => ({ repo, number })));
  // Kept from the last run, on the tracked ticket by title, on the listed PR's ticket by Linear attachment. Not the
  // unrelated, unlabeled or payroll tracking ones, and the listed PR only once.
  expect(refs.slice(listed.length)).toEqual([
    { repo, number: 90000, branches: branches(repo), ticket },
    { repo, number: 90001, branches: branches(repo), ticket },
    { repo: last.repo, number: 90005, branches: branches(last.repo), ticket: attached },
  ]);
  expect(refs.find((ref) => ref.repo === last.repo && ref.number === last.number)!.ticket).toBe(attached);
});

it("marks a merged PR on each branch that contains its merge commit, asking GitHub once per yes", async () => {
  const calls: string[][] = [];
  const status: Record<string, string> = { "release-v0.1.15": "behind", main: "diverged" };
  const gh: Gh = async (args) => {
    calls.push(args);
    if (args[1] === "graphql") {
      return JSON.stringify({ data: {
        p0: { pullRequest: { number: 101, url: link("rows-frontend", 101), title: "Example fix", state: "MERGED", isDraft: false,
          baseRefName: "dev", mergedAt: "2026-12-20T15:00:00Z", reviewDecision: "APPROVED", mergeCommit: { oid: "c101" }, repository: { name: "rows-frontend" } } },
        p1: { pullRequest: { number: 102, url: link("rows-frontend", 102), title: "Prod copy", state: "OPEN", isDraft: true,
          baseRefName: "main", mergedAt: null, reviewDecision: null, mergeCommit: null, repository: { name: "rows-frontend" },
          latestOpinionatedReviews: { nodes: [{ state: "COMMENTED" }, { state: "APPROVED" }] } } },
        p2: { pullRequest: null },
      } });
    }
    const branch = decodeURIComponent(/compare\/(.+)\.\.\./.exec(args[1])![1]);
    if (branch === "release-gone") throw new Error("gh: Not Found (HTTP 404)");
    return status[branch] + "\n";
  };
  const branches = ["dev", "release-v0.1.15", "main", "release-gone"];
  const refs = [101, 102, 9].map((number) => ({ repo: "rows-frontend", number, branches }));

  expect(await fetchTrackedPrs(gh, refs)).toEqual([
    { link: link("rows-frontend", 101), repo: "rows-frontend", number: 101, title: "Example fix", state: "MERGED", draft: false,
      base: "dev", merged_at: "2026-12-20T15:00:00Z", review_decision: "APPROVED", on: ["dev", "release-v0.1.15"] },
    { link: link("rows-frontend", 102), repo: "rows-frontend", number: 102, title: "Prod copy", state: "OPEN", draft: true,
      base: "main", review_decision: "APPROVED", on: [] },
  ]);
  // dev is the base (no call); release, main and the deleted branch are compared.
  expect(calls.slice(1).map((args) => args[1])).toEqual([
    "repos/ROWSHR/rows-frontend/compare/release-v0.1.15...c101",
    "repos/ROWSHR/rows-frontend/compare/main...c101",
    "repos/ROWSHR/rows-frontend/compare/release-gone...c101",
  ]);

  calls.length = 0;
  status.main = "behind";
  expect((await fetchTrackedPrs(gh, refs))[0].on).toEqual(["dev", "release-v0.1.15", "main"]);
  expect(calls.slice(1).map((args) => args[1].split("/compare/")[1])).toEqual(["main...c101", "release-gone...c101"]);
});

it("reads tracked Linear tickets: status, assignee, priority, open blockers and attached PRs", async () => {
  let query = "";
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    query = JSON.parse(String(init.body)).query;
    return { ok: true, status: 200, json: async () => ({ data: {
      i0: {
        identifier: "ROWS-101", url: "https://linear.app/rows/issue/ROWS-101/example", title: "Example title", priorityLabel: "High",
        state: { name: "Todo", type: "unstarted" }, assignee: { name: "Example Person" },
        inverseRelations: { nodes: [
          { type: "blocks", issue: { identifier: "ROWS-102", state: { type: "started" } } },
          { type: "blocks", issue: { identifier: "ROWS-103", state: { type: "completed" } } },
          { type: "related", issue: { identifier: "ROWS-104", state: { type: "started" } } },
        ] },
        attachments: { nodes: [{ url: "https://github.com/ROWSHR/rows-frontend/pull/9001" }, { url: "https://example.com/doc" }] },
      },
      i1: null,
    } }) };
  }) as unknown as typeof fetch;

  expect(await fetchLinearIssues({ apiKey: "fixture", ids: ["ROWS-101", "ROWS-9", '") { x }'], fetchImpl })).toEqual([{
    id: "ROWS-101", url: "https://linear.app/rows/issue/ROWS-101/example", title: "Example title", status: "Todo", status_type: "unstarted",
    assignee: "Example Person", priority: "High", blocked_by: ["ROWS-102"], prs: ["https://github.com/rowshr/rows-frontend/pull/9001"],
  }]);
  expect(query).toContain('i0: issue(id: "ROWS-101")');
  expect(query).toContain('i1: issue(id: "ROWS-9")');
  expect(query).not.toContain("{ x }");
});
