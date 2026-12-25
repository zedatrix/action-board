import { describe, expect, it } from "vitest";
import { commentsText, feedByLink, isHotfixReady, labelTint, lastUpdatedText, linkKey, normalizeHotfixTickets, normalizeItem, openReasons, prNumberLabel } from "../src/prFeed";
import { feedPr } from "./feed-pr";

describe("linkKey", () => {
  it("drops surrounding space, trailing slashes, #fragment and ?query, and ignores case", () => {
    const k = linkKey("https://github.com/ROWSHR/rows-backend/pull/1986");
    for (const v of [" https://github.com/ROWSHR/rows-backend/pull/1986/ ", "https://github.com/rowshr/rows-backend/pull/1986#discussion_r1", "https://github.com/ROWSHR/rows-backend/pull/1986/?x=1"])
      expect(linkKey(v)).toBe(k);
    expect(linkKey("https://github.com/ROWSHR/rows-backend/pull/19860")).not.toBe(k);
    expect(linkKey(undefined)).toBe("");
  });
});

describe("prNumberLabel", () => {
  it.each([
    ["rows-backend/pull/1846", "BE #1846"],
    ["rows-frontend/pull/1680/?x=1#comment", "FE #1680"],
    ["ROWS-ADMIN/pull/42", "AD #42"],
    ["crm/pull/57", "crm #57"],
    ["rows-backend/issues/1846", ""],
    ["rows-backend/pull/1846xyz", ""],
  ])("labels %s as %s", (path, label) => {
    expect(prNumberLabel(`https://github.com/owner/${path}`)).toBe(label);
  });

  it("uses feed metadata when available and requires a GitHub PR link", () => {
    const feed = { repo: "rows-admin", number: 42 };
    expect(prNumberLabel("https://github.com/owner/old-name/pull/42", feed)).toBe("AD #42");
    expect(prNumberLabel("https://github.com/owner/rows-admin/pull/42", { repo: "", number: 0 })).toBe("AD #42");
    expect(prNumberLabel("https://example.com/owner/rows-admin/pull/42", feed)).toBe("");
    expect(prNumberLabel(undefined, feed)).toBe("");
  });
});

describe("normalizeItem and feedByLink", () => {
  it("coerces a bad row field by field instead of failing", () => {
    const p = normalizeItem({ link: "https://github.com/o/r/pull/1", number: 1, title: "T", ci: "exploded", labels: [{ name: "bug", color: 7 }, "x", { color: "fff" }], checks: null, comments: "9", unresolved: [{ author: "a", body: "b", url: "javascript:alert(1)" }], unresolved_count: 0 });
    expect(p).toMatchObject({ ci: "none", labels: [{ name: "bug", color: "" }], checks: { passed: 0, failed: 0, pending: 0 }, comments: 0, unresolved_count: 1, unresolved_more: false, head_oid: "", reviewers: [] });
    expect("body" in p!).toBe(false);
    expect(p!.unresolved[0]).toEqual({ author: "a", path: "", body: "b", url: "" });
    expect(normalizeItem({ link: "l", head_oid: 123, reviewers: null, unresolved_more: true }))
      .toMatchObject({ head_oid: "", reviewers: [], unresolved_more: true });
    expect(normalizeItem({ link: "l", unresolved_more: "yes" })!.unresolved_more).toBe(false);
    expect(normalizeItem("nope")).toBeNull();
    expect(normalizeItem({ number: 1 })).toBeNull();
  });

  it("reads the pre-change #1986 cache row with empty reviewer facts", () => {
    const { head_oid: _headOid, reviewers: _reviewers, ...legacyRow } = feedPr(1986);
    const before = { prs: [legacyRow] } as Parameters<typeof feedByLink>[0];
    const pr = feedByLink(before).get(linkKey(legacyRow.link));
    expect(pr).toMatchObject({ number: 1986, head_oid: "", reviewers: [] });
  });

  it("normalizes valid reviewer entries and drops malformed ones", () => {
    const p = normalizeItem({
      link: "l", head_oid: "123456789",
      reviewers: [
        null,
        { login: " ", state: "COMMENTED" },
        { login: "reviewer", state: "OTHER" },
        { login: " reviewer ", state: "APPROVED", at: "invalid", commit: "123456789", on_head: "yes", requested: true },
      ],
    });
    expect(p).toMatchObject({
      head_oid: "123456789",
      reviewers: [{ login: "reviewer", state: "APPROVED", at: "", commit: "12345678", on_head: false, requested: true }],
    });
  });

  it("keeps created_at, and reads an older cache row without it as empty", () => {
    expect(normalizeItem({ link: "l", created_at: "2026-11-20T08:30:00Z" })!.created_at).toBe("2026-11-20T08:30:00Z");
    expect(normalizeItem({ link: "l", number: 1, title: "T" })!.created_at).toBe("");
    expect(normalizeItem({ link: "l", created_at: 5 })!.created_at).toBe("");
  });

  it("preserves merged hotfix metadata and discards unsafe ticket URLs", () => {
    const ticket = { id: "ROWS-1", url: "https://linear.app/rows/issue/ROWS-1", title: "Fix" };
    const merged = feedPr(1, { merged_hotfix: true, state: "MERGED", merged_at: "2026-11-30T13:00:00Z", ticket });
    expect(normalizeItem(merged)).toMatchObject({
      merged_hotfix: true, state: "MERGED", merged_at: merged.merged_at, ticket,
    });
    expect(normalizeItem({ ...merged, ticket: { ...ticket, url: "https://linear.app.evil.test/" } })?.ticket).toBeUndefined();
  });

  it("maps PRs by linkKey, first one winning, and tolerates a missing list", () => {
    const m = feedByLink({ prs: [feedPr(1, { title: "first" }), feedPr(1, { title: "second" }), feedPr(2)] });
    expect([...m.keys()]).toEqual([linkKey(feedPr(1).link), linkKey(feedPr(2).link)]);
    expect(m.get(linkKey(feedPr(1).link))!.title).toBe("first");
    expect(feedByLink(null).size).toBe(0);
    expect(feedByLink({ prs: "x" as never }).size).toBe(0);
  });
});

describe("hotfix tickets", () => {
  const pr = { number: 1, title: "Fix", repo: "rows-backend", link: "https://github.com/ROWSHR/rows-backend/pull/1" } as const;
  const ticket = { id: "rows-1", url: "https://linear.app/rows/issue/ROWS-1", title: "Fix", status: "Done", completed: true };

  it.each([
    ["main", "MERGED", true],
    ["master", "MERGED", true],
    ["main", "OPEN", false],
    ["master", "CLOSED", false],
    ["dev", "MERGED", false],
    ["release-3", "MERGED", false],
  ] as const)("derives readiness for %s and %s", (base, state, ready) => {
    expect(isHotfixReady({ prs: [{ ...pr, base, state }] })).toBe(ready);
    expect(isHotfixReady({ prs: [] })).toBe(false);
  });

  it("normalizes ticket identifiers and sorts valid children, while tolerating missing data", () => {
    const closed = { ...pr, base: "main", state: "CLOSED" };
    const open = { ...closed, link: closed.link.replace(/1$/, "2"), number: 2, state: "OPEN" };
    expect(normalizeHotfixTickets(undefined)).toEqual([]);
    expect(normalizeHotfixTickets([{ ...ticket, prs: [closed, open] }, { ...ticket, prs: [{ ...open, link: "https://example.test" }] }]))
      .toEqual([{ ...ticket, id: "ROWS-1", prs: [open, closed] }]);
  });
});

describe("openReasons", () => {
  it("lists standing change requests before failing checks and open threads", () => {
    const allen = { login: "allenmabraham", state: "CHANGES_REQUESTED", at: "", commit: "4da8ec89", on_head: true, requested: false } as const;
    expect(openReasons(feedPr(1))).toEqual([]);
    expect(openReasons(feedPr(1, { reviewers: [allen, { ...allen, login: "another-user", requested: true }], failing_checks: 1, unresolved_count: 1 }))).toEqual([
      "changes requested by Allen", "changes requested by another-user · re-review requested", "1 failing check", "1 open thread",
    ]);
    expect(openReasons(feedPr(1, { failing_checks: 3, unresolved_count: 12 }))).toEqual(["3 failing checks", "12 open threads"]);
    // An older feed without failing_checks still counts checks.failed.
    expect(openReasons(feedPr(1, { checks: { passed: 1, failed: 2, pending: 0 } }))).toEqual(["2 failing checks"]);
  });

  it("uses reviewer states when an older cache has only a PR-level decision", () => {
    expect(openReasons(normalizeItem({ link: "l", review_decision: "CHANGES_REQUESTED" })!)).toEqual([]);
  });

  it("says N+ open threads when the feed could not inspect all threads", () => {
    expect(openReasons(feedPr(1, { unresolved_count: 3, unresolved_more: true }))).toEqual(["3+ open threads"]);
    expect(openReasons(feedPr(1, { unresolved_count: 1, unresolved_more: true }))).toEqual(["1+ open threads"]);
    expect(openReasons(feedPr(1, { unresolved_count: 0, unresolved_more: true }))).toEqual(["0+ open threads"]);
  });

  it("says 1 comment and N comments", () => {
    expect([commentsText(1), commentsText(4)]).toEqual(["1 comment", "4 comments"]);
  });
});

describe("lastUpdatedText", () => {
  it("says Last updated h:mm AM/PM ET, in America/New_York through daylight saving", () => {
    expect(lastUpdatedText("2026-11-26T20:49:00Z")).toBe("Last updated 3:49 PM ET");
    expect(lastUpdatedText("2026-11-26T15:04:00.000Z")).toBe("Last updated 10:04 AM ET");
    expect(lastUpdatedText("2026-07-01T04:05:00Z")).toBe("Last updated 12:05 AM ET");
    expect(lastUpdatedText("nope")).toBe("Last updated: unknown");
  });
});

describe("labelTint", () => {
  it("tints only six-digit hex colors", () => {
    expect(labelTint("d73a4a")).toEqual({ backgroundColor: "rgba(215, 58, 74, 0.18)", borderColor: "rgba(215, 58, 74, 0.7)" });
    for (const bad of ["", "fff", "red;background:url(x)", "#d73a4a"]) expect(labelTint(bad)).toBeUndefined();
  });
});
