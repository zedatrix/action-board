import { documents } from "./data/documents";
import { payroll } from "./data/payroll";
import { payrollTestable } from "./data/payroll-testable";
import type { Board } from "./data/types";
import type { PrFeed } from "./feedTypes";
import { feedByLink, linkKey, normalizeHotfixTickets } from "./prFeed";
import { classifyPr, PAYROLL_TITLE, testablePayrollLinks, withFeedBranches, type PrRow } from "./prs";

export { linkKey };

export type Project = "payroll" | "documents";
type Projects = {
  payrollTickets: ReadonlySet<string>;
  payrollLinks: Iterable<string>;
  documentsTickets: ReadonlySet<string>;
};
type ProjectPrFields = Parameters<typeof classifyPr>[0];
type GlancePr = Exclude<PrRow, { origin: "hotfix" }>;
export type ProjectPrRow = GlancePr & { key: string; project: Project };

export const ticketKeys = (text: unknown): string[] =>
  typeof text === "string" ? [...text.matchAll(/(?<![a-z\d])ROWS-\d+(?![a-z\d])/gi)].map(([id]) => id.toUpperCase()) : [];

export function loadedProjects(): Projects {
  return {
    payrollTickets: new Set([payroll.parent.id, ...payrollTestable.items.map(({ ticket }) => ticket)
      .filter((ticket) => /^ROWS-\d+$/i.test(ticket))].map((id) => id.toUpperCase())),
    payrollLinks: testablePayrollLinks(),
    documentsTickets: new Set([documents.parent.id, ...documents.tickets.map(({ id }) => id)].map((id) => id.toUpperCase())),
  };
}

const lower = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
const DOCUMENTS_LABELS = ["documents", "library", "document library", "library feature"];

export function projectOfPr(pr: ProjectPrFields, projects: Projects): Project | null {
  return classifyProject(pr, projects);
}

function classifyProject(pr: ProjectPrFields, projects: Projects, feedTitle?: string): Project | null {
  const head = lower(pr.head);
  if (lower(pr.base) === "payroll" || head.startsWith("payroll/")) return "payroll";

  const keys = [...ticketKeys(pr.title), ...ticketKeys(pr.head), ...ticketKeys(feedTitle)];
  const labels = pr.labels?.map(({ name }) => lower(name)) ?? [];
  if (keys.some((key) => projects.documentsTickets.has(key))
      || /^(documents|library|document-library)\//.test(head)
      || labels.some((label) => DOCUMENTS_LABELS.includes(label))) return "documents";

  const title = typeof pr.title === "string" ? pr.title : "";
  const key = linkKey(pr.link);
  if (PAYROLL_TITLE.test(title) || PAYROLL_TITLE.test(feedTitle ?? "")
      || keys.some((id) => projects.payrollTickets.has(id))
      || labels.some((label) => label.startsWith("payroll"))) return "payroll";
  if (key) for (const link of projects.payrollLinks) if (linkKey(link) === key) return "payroll";
  return null;
}

// Use the same branch, repo, pin and label rules as the PRs tab for hotfixes.
export function isProjectPr(row: PrRow | ProjectPrFields, projects = loadedProjects()): Project | null {
  if ("origin" in row && row.origin === "hotfix") return null;
  const pr = "origin" in row ? withFeedBranches(row) : row;
  if (classifyPr(pr, []) === "hotfix") return null;
  return "origin" in row ? classifyProject(pr, projects, row.feed?.title) : projectOfPr(pr, projects);
}

// The page and section check use the same joins and eligibility rules.
export function projectPrRows(glance: Pick<Board["glance"], "waiting" | "others">, feed: PrFeed): ProjectPrRow[] {
  const projects = loadedProjects();
  const byLink = feedByLink(feed);
  const excluded = new Set([
    ...(feed.closed_hotfix_pins ?? []).map(linkKey),
    ...normalizeHotfixTickets(feed.hotfix_tickets).flatMap(({ prs }) => prs.map(({ link }) => linkKey(link))),
  ]);
  const rows: ProjectPrRow[] = [];
  const add = (row: GlancePr) => {
    const key = linkKey(row.item.link) || `${row.origin}:${row.item.title}`;
    if (excluded.has(key)) return;
    excluded.add(key);
    const pr = row.feed;
    if (pr?.involves === false || pr?.merged_hotfix || pr?.state === "MERGED" || pr?.state === "CLOSED") return;
    const project = isProjectPr(row, projects);
    if (project) rows.push({ ...row, key, project });
  };
  for (const item of glance.waiting) add({ item, origin: "waiting", feed: byLink.get(linkKey(item.link)) });
  for (const item of glance.others ?? []) add({ item, origin: "others", feed: byLink.get(linkKey(item.link)) });
  for (const pr of byLink.values()) {
    add({ origin: "others", item: { ...pr, who: pr.author }, feed: pr });
  }
  const updated = (row: ProjectPrRow) => Date.parse(row.feed?.updated_at ?? "") || 0;
  return rows.sort((a, b) => updated(b) - updated(a));
}
