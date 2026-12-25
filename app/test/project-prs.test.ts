import { expect, it, vi } from "vitest";
import { isProjectPr, loadedProjects, projectOfPr } from "../src/projectPrs";
import { feedPr } from "./feed-pr";

const { documents, payrollLink } = vi.hoisted(() => ({
  documents: { parent: { id: "ROWS-5349" }, tickets: [{ id: "ROWS-5350" }, { id: "ROWS-5363" }] },
  payrollLink: "https://github.com/ROWSHR/rows-frontend/pull/999",
}));
vi.mock("../src/data/documents", () => ({ documents }));
vi.mock("../src/data/payroll", () => ({ payroll: { parent: { id: "ROWS-2628" } } }));
vi.mock("../src/data/payroll-testable", () => ({
  payrollTestable: { items: [{ ticket: "rows-9001", pr_url: payrollLink }, { ticket: "BE-38b", pr_url: "" }] },
}));

it.each([
  ["payroll base", { base: " Payroll " }, "payroll"],
  ["payroll head", { head: "PAYROLL/feature" }, "payroll"],
  ["payroll title with known dev base", { base: "dev", title: " payroll BE-38b: reminder" }, "payroll"],
  ["normalized payroll link", { link: payrollLink.toUpperCase() + "/?foo=1" }, "payroll"],
  ["payroll parent", { title: "Refresh ROWS-2628" }, "payroll"],
  ["payroll testable ticket", { head: "feature/rows-9001_refresh" }, "payroll"],
  ["payroll label", { labels: [{ name: " Payroll " }] }, "payroll"],
  ["payroll label prefix", { labels: [{ name: "Payroll-QA" }] }, "payroll"],
  ["documents parent", { title: "Prepare (rows-5349)" }, "documents"],
  ["documents first child", { title: "Upload ROWS-5350" }, "documents"],
  ["documents last child", { head: "feature/rows-5363-cleanup" }, "documents"],
  ["documents branch", { head: "Documents/upload" }, "documents"],
  ["library branch", { head: "library/upload" }, "documents"],
  ["document-library branch", { head: "DOCUMENT-LIBRARY/upload" }, "documents"],
  ...["Documents", "Library", "Document Library", "Library Feature"].map((name) => [
    `${name} label`, { labels: [{ name }] }, "documents",
  ] as const),
  ["payroll base over documents key", { base: "PAYROLL", head: "feature/ROWS-5350" }, "payroll"],
  ["payroll head over documents key and label", { title: "ROWS-5349", head: "payroll/fix", labels: [{ name: "Library" }] }, "payroll"],
  ["documents key over payroll title, link, ticket and label", {
    title: "Payroll FE-22a: migrate ROWS-2628 into ROWS-5350", link: payrollLink, labels: [{ name: "payroll" }],
  }, "documents"],
  ["unrelated PR", { base: "dev", title: "Fix payroll rounding (ROWS-1)", labels: [{ name: "Library cleanup" }] }, null],
  ["partial keys", { title: "XROWS-5350 ROWS-53500 ROWS-5350x" }, null],
] as const)("classifies %s", (_name, pr, expected) => {
  expect(projectOfPr(pr, loadedProjects())).toBe(expected);
});

it("reads newly added Documents children at call time", () => {
  const pr = { head: "feature/rows-5364-new-child" };
  expect(projectOfPr(pr, loadedProjects())).toBeNull();
  documents.tickets.push({ id: "ROWS-5364" });
  try {
    expect(projectOfPr(pr, loadedProjects())).toBe("documents");
  } finally {
    documents.tickets.pop();
  }
});

it.each(["rows-backend", "rows-frontend", "rows-admin"])("classifies project PRs in %s", (repo) => {
  const link = `https://github.com/ROWSHR/${repo}/pull/1`;
  expect(isProjectPr(feedPr(1, { link, repo, head: "library/assets" }))).toBe("documents");
  expect(isProjectPr(feedPr(1, { link, repo, base: "payroll" }))).toBe("payroll");
});

it.each([
  { base: "main" }, { base: "master" }, { base: "release-1" }, { base: "hotfix-next" },
  { head: "hotfix/ROWS-5350" }, { base: "payroll", pinned_hotfix: true },
  { hotfix_label: true }, { linear_hotfix: true }, { labels: [{ name: "Hotfix ⚠️", color: "" }] },
])("leaves the hotfix in its existing PR view (%j)", (extra) => {
  const pr = feedPr(1, { title: "ROWS-5350 Upload files", ...extra });
  expect(projectOfPr(pr, loadedProjects())).not.toBeNull();
  expect(isProjectPr(pr)).toBeNull();
  expect(isProjectPr({ origin: "waiting", item: { title: pr.title, who: "QA", link: pr.link }, feed: pr })).toBeNull();
});
