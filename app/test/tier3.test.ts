import { describe, expect, it } from "vitest";
import type { Tier3Pr } from "../src/feedTypes";
import {
  classifyTier3, countOtherHumanApprovalsAtHead, isCallyReview, isTier3Ready, needsEthan,
  sortTier3, tier3HumanApprovalLabel, tier3HumanApprovers,
} from "../src/tier3";
import { tier3Pr } from "./feed-pr";
import fixture from "./fixtures/rows-backend-1679.json";

const approved = "**Cally QA:** Approved at `6374877`";
const changes = "**Cally QA:** Changes requested at `3594e9f`";
const head = "6374877" + "a".repeat(33);
const old = "3594e9f" + "2".repeat(33);
const login = "zedatrix";
const review = (body: string, state = "APPROVED", oid = head, submittedAt = "2026-12-02T13:00:00Z") =>
  ({ body, state, submittedAt, commit: { oid }, author: { login } });
const node = {
  number: 2015, state: "OPEN", isDraft: false, author: { login: "ari" }, title: "Fix cutoff",
  url: "https://github.com/ROWSHR/rows-backend/pull/2015", repository: { name: "rows-backend" },
  headRefOid: head, headRefName: "fix/rows-1234-cutoff",
  labels: { nodes: [{ name: "review-tier:3" }] },
};
const classify = (...reviews: ReturnType<typeof review>[]) =>
  classifyTier3({ ...node, ownReviews: { nodes: reviews } }, login)!;

const humanReview = (reviewer: string, overrides: Partial<ReturnType<typeof review>> = {}, typename = "User") =>
  ({ ...review("Looks good"), ...overrides, author: { login: reviewer, __typename: typename } });

describe("other human approvals at head", () => {
  it.each([
    { names: [], label: "Waiting (0/2)" },
    { names: ["Alba"], label: "Waiting (1/2)" },
    { names: ["Alba", "Wren"], label: "Ready for you (2/2)" },
    { names: ["Alba", "Wren", "Jules"], label: "Ready for you (3/2)" },
  ])("reports $label", ({ names, label }) => {
    const pr = { ...node, ownReviews: { nodes: [review(approved)] },
      allReviews: { nodes: names.map((name) => humanReview(name)) } };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: names.length, logins: names });
    const classified = classifyTier3(pr, login)!;
    expect(classified).toMatchObject({ otherHumanApprovalsAtHead: names.length, otherHumanApproversAtHead: names });
    expect(tier3HumanApprovalLabel(classified)).toBe(label);
  });

  it("combines all three sources and returns unique logins in approval time order", () => {
    const pr = {
      ...node,
      allReviews: { nodes: [null, humanReview("Alba", { submittedAt: "2026-12-02T15:00:00Z" })] },
      latestOpinionatedReviews: { nodes: [humanReview("alba", { submittedAt: "2026-12-02T15:00:00Z" }), humanReview("Wren")] },
      latestReviews: { nodes: [humanReview("Jules", { submittedAt: "2026-12-02T14:00:00Z" })] },
    };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: 3, logins: ["Wren", "Jules", "Alba"] });
  });

  it.each([old, head.slice(0, 7), head.toUpperCase(), ""])("requires an exact nonempty head rather than %s", (oid) => {
    const pr = { ...node, allReviews: { nodes: [humanReview("Alba", { commit: { oid } })] } };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: 0, logins: [] });
    expect(countOtherHumanApprovalsAtHead(pr, "")).toEqual({ count: 0, logins: [] });
  });

  it("uses the latest decision across sources, even when a change request is on an older commit", () => {
    const pr = {
      ...node,
      allReviews: { nodes: [humanReview("Alba"), humanReview("Wren")] },
      latestOpinionatedReviews: { nodes: [humanReview("alba", {
        state: "CHANGES_REQUESTED", commit: { oid: old }, submittedAt: "2026-12-02T14:00:00Z",
      })] },
    };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: 1, logins: ["Wren"] });
  });

  it("ignores comments, pending reviews, and dismissals when picking the latest decision", () => {
    const pr = { ...node, allReviews: { nodes: [humanReview("Alba"), humanReview("Wren", { state: "DISMISSED" })] },
      latestReviews: { nodes: ["PENDING", "COMMENTED", "DISMISSED"].map((state) =>
        humanReview("alba", { state, submittedAt: "2026-12-02T14:00:00Z" })) } };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: 1, logins: ["Alba"] });
  });

  it.each([
    ["Zedatrix", "User"], ["Viewer", "User"], ["ARI", "User"],
    ["github-actions[bot]", "User"], ["Copilot[BOT]", "User"], ["CustomTool", "Bot"],
    ["Dependabot", "User"], ["Cursor-Bugbot", "User"], ["organization", "Organization"],
  ])("excludes %s (%s)", (reviewer, typename) => {
    const pr = { ...node, allReviews: { nodes: [humanReview(reviewer, {}, typename)] } };
    expect(countOtherHumanApprovalsAtHead(pr, head, "viewer")).toEqual({ count: 0, logins: [] });
    expect(classifyTier3(pr, "viewer")?.otherHumanApprovalsAtHead).toBe(0);
  });

  it("excludes Cally signatures even when the same review appears without a body", () => {
    const { body, ...unsignedCopy } = humanReview("Alba", { body: approved });
    const pr = {
      ...node,
      allReviews: { nodes: [{ ...unsignedCopy, body }, humanReview("zedatrix", { body: approved })] },
      latestOpinionatedReviews: { nodes: [unsignedCopy, humanReview("Wren")] },
    };
    expect(countOtherHumanApprovalsAtHead(pr, head)).toEqual({ count: 1, logins: ["Wren"] });
  });

  it("defaults old cache rows to zero approvals and no logins", () => {
    expect(tier3HumanApprovalLabel({ cally: "pending" })).toBe("Waiting (0/2)");
    expect(tier3HumanApprovers({})).toEqual([]);
  });
});

describe("Tier 3 review classification", () => {
  it.each([approved, changes, "cally QA: done", "Signed Cally, Ethan’s QA bot"])("recognizes %s", (body) => {
    expect(isCallyReview(body)).toBe(true);
  });

  it.each(["Looks good to me", "", undefined])("treats %s as unsigned", (body) => {
    expect(isCallyReview(body)).toBe(false);
  });

  it("waits on Cally for rows-backend #1679", () => {
    const { pr, reviews } = fixture;
    const nodes = reviews.map(({ state, submitted_at, body, commit_id, user }) => ({
      state, submittedAt: submitted_at, body, commit: { oid: commit_id },
      author: { login: user.login, __typename: user.type === "Bot" ? "Bot" : "User" },
    }));
    const classified = classifyTier3({
      ...pr, author: { login: pr.author }, repository: { name: "rows-backend" },
      labels: { nodes: pr.labels.map((name) => ({ name })) },
      ownReviews: { nodes: nodes.filter((review) => review.author.login === login) },
      allReviews: { nodes }, latestReviews: { nodes },
    }, login)!;
    expect(classified.otherHumanApprovalsAtHead).toBe(2);
    expect(isTier3Ready(classified)).toBe(false);
    expect(classified.cally).toBe("stale");
    expect(tier3HumanApprovalLabel(classified)).toBe("Waiting on Cally (2/2)");
  });

  it.each([
    { name: "approval at head", qa: review(approved), cally: "approved", ready: true, label: "Ready for you (2/2)" },
    { name: "approval at an older commit", qa: review(approved.replace("6374877", "3594e9f"), "APPROVED", old), cally: "stale" },
    { name: "dismissed approval", qa: review(approved, "DISMISSED"), cally: "pending" },
    { name: "no review", cally: "pending" },
    { name: "commented approval", qa: review(approved, "COMMENTED"), cally: "pending" },
    { name: "commented change request", qa: review(changes, "COMMENTED"), cally: "pending" },
    { name: "change request at head", qa: review("Cally QA: see notes", "CHANGES_REQUESTED"), cally: "changes_requested" },
    { name: "change request in the body", qa: review(changes), cally: "changes_requested" },
    { name: "head named in an older approval", qa: review(approved, "APPROVED", old), cally: "stale" },
    { name: "approval without the verdict text", qa: review("Cally QA: retested"), cally: "pending" },
    { name: "approval without a commit", qa: review(approved, "APPROVED", ""), cally: "pending" },
    { name: "approval with a short commit", qa: review(approved, "APPROVED", head.slice(0, 7)), cally: "stale" },
    { name: "approval with an upper-case commit", qa: review(approved, "APPROVED", head.toUpperCase()), cally: "stale" },
    { name: "approval at head with one human", qa: review(approved), cally: "approved", humans: ["Alba"], label: "Waiting (1/2)" },
  ])("classifies $name", ({ qa, cally, humans = ["Alba", "Wren"], ready = false, label = "Waiting on Cally (2/2)" }) => {
    const pr = classifyTier3({
      ...node, ownReviews: { nodes: qa ? [qa] : [] },
      allReviews: { nodes: humans.map((name) => humanReview(name)) },
    }, login)!;
    expect(pr.cally).toBe(cally);
    expect(isTier3Ready(pr)).toBe(ready);
    expect(tier3HumanApprovalLabel(pr)).toBe(label);
  });

  it("records the posted commit and verdict date when the body names another commit", () => {
    const qa = review(approved.replace("6374877", "3594e9f"));
    expect(classify(qa)).toMatchObject({ cally: "approved", cally_at: qa.submittedAt, cally_commit: head });
  });

  it("uses the latest verdict including changes requested at an old commit and skips dismissed and pending reviews", () => {
    const reject = review(changes, "CHANGES_REQUESTED", old, "2026-12-02T14:00:00Z");
    expect(classify(
      review("Cally QA: queued", "COMMENTED", head, "2026-12-02T17:00:00Z"),
      review(approved, "DISMISSED", head, "2026-12-02T16:00:00Z"),
      review(approved, "PENDING", head, "2026-12-02T15:00:00Z"),
      review(approved), reject,
    )).toMatchObject({ cally: "stale", cally_at: reject.submittedAt, cally_commit: old });
  });

  it("requires a personal approval at head without a later personal change request", () => {
    const good = review("Looks good");
    expect(classify(good).ethan).toBe("approved");
    expect(classify(review("Looks good", "APPROVED", old)).ethan).toBe("needed");
    expect(classify(good, review(approved, "APPROVED", head, "2026-12-02T15:00:00Z"),
      review("Follow-up", "COMMENTED", head, "2026-12-02T16:00:00Z")).ethan).toBe("approved");
    expect(classify(review("Please fix", "CHANGES_REQUESTED", old, "2026-12-02T14:00:00Z"), good).ethan).toBe("needed");
    expect(classify({ ...good, author: { login: "other" } }).ethan).toBe("needed");
  });

  it.each([
    { isDraft: true }, { labels: { nodes: [{ name: "Review-tier:3" }] } }, { labels: { nodes: [] } },
    { state: "CLOSED" }, { state: "MERGED" }, { author: { login: "Zedatrix" } },
  ])("excludes %j", (overrides) => {
    expect(classifyTier3({ ...node, ...overrides }, login)).toBeUndefined();
  });

  it("uses the first ticket in the title before the branch, and marks only requests for the viewer", () => {
    expect(classify().ticket).toEqual({ id: "ROWS-1234", url: "https://linear.app/rows/issue/ROWS-1234" });
    expect(classify().requested).toBe(false);
    const pr = classifyTier3({
      ...node, title: "rows-52 and ROWS-53",
      reviewRequests: { nodes: [null, { requestedReviewer: { login: "Zedatrix" } }] },
    }, login);
    expect(pr).toMatchObject({ requested: true, ticket: { id: "ROWS-52", url: "https://linear.app/rows/issue/ROWS-52" } });
  });

  it("sorts by Cally status then newest first without changing the input", () => {
    const base = { ...classify(), ci: "none", checks: { passed: 0, failed: 0, pending: 0 } } as const;
    const prs: Tier3Pr[] = (["pending", "stale", "changes_requested", "approved"] as const).flatMap((cally) =>
      [1, 2].map((day) => ({ ...base, cally, updated_at: `2026-12-0${day}T13:00:00Z` })));
    const sorted = sortTier3(prs);
    expect(sorted).toEqual([...prs].reverse());
    expect(prs[0].cally).toBe("pending");
    expect(needsEthan(base)).toBe(true);
    expect(needsEthan({ ...base, ethan: "approved" })).toBe(false);
  });

  it("puts ready rows first even when waiting rows are newer", () => {
    const waiting = tier3Pr(1, { cally: "approved", updated_at: "2026-12-02T14:00:00Z" });
    const blocked = tier3Pr(2, { otherHumanApprovalsAtHead: 2 });
    const ready = tier3Pr(3, { cally: "approved", otherHumanApprovalsAtHead: 2 });
    expect(sortTier3([waiting, blocked, ready])).toEqual([ready, waiting, blocked]);
  });
});
