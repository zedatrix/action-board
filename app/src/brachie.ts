import { brachieHotfixes } from "./data/brachie-hotfixes";
import type { TrackedPr, TrackedPrRef } from "./feedTypes";

type Repo = "rows-frontend" | "rows-backend";
type Client = string;
export type BrachiePr = { repo: Repo; number: number; client: Client; purpose: string; copy_of?: number; note?: string };
export type BrachieTicket = { id: string; area: "BE" | "FE"; client: Client; purpose: string; note?: string; payroll_tracking?: true };
// title: tab label and heading; intro: the sentence before the source link; sourceLabel: the link text.
export type BrachieHotfixes = { title: string; intro: string; source: string; sourceLabel: string; release: string; prs: BrachiePr[]; tickets: BrachieTicket[] };

export const PROD: Record<Repo, string> = { "rows-frontend": "main", "rows-backend": "master" };

export const stages = (repo: Repo, release = brachieHotfixes.release) => [
  { label: "Dev", branch: "dev" },
  { label: release.replace(/^release-v/, ""), branch: release },
  { label: "Prod", branch: PROD[repo] },
];

// What the feed looks up: every listed PR and the originals they copy, each checked against its repo's three branches,
// every ticket, and the hotfix tickets whose hotfix-labeled PRs the feed adds (all but payroll tracking).
export function brachieTracked(data = brachieHotfixes): { prs: TrackedPrRef[]; tickets: string[]; hotfixTickets: string[] } {
  const refs = new Map<string, TrackedPrRef>();
  for (const pr of data.prs) {
    for (const number of [pr.number, pr.copy_of]) {
      if (number) refs.set(`${pr.repo}#${number}`, { repo: pr.repo, number, branches: stages(pr.repo, data.release).map((s) => s.branch) });
    }
  }
  return {
    prs: [...refs.values()],
    tickets: data.tickets.map((t) => t.id),
    hotfixTickets: data.tickets.filter((t) => !t.payroll_tracking).map((t) => t.id),
  };
}

const listedIn = (repo: string, root: number, data: BrachieHotfixes) =>
  [root, ...data.prs.filter((p) => p.repo === repo && p.copy_of === root).map((p) => p.number)];

// Rows the feed auto-included: hotfix-labeled PRs on a tracked ticket that the list does not name.
export function autoPrs(live: readonly TrackedPr[], data = brachieHotfixes): TrackedPr[] {
  return live.filter((row) => row.ticket && !data.prs.some((p) => p.repo === row.repo && (p.number === row.number || p.copy_of === row.number)));
}

// The listed fix (its root PR number) an auto PR copies: it targets 0.1.15 or prod, and its ticket belongs to exactly
// one listed fix in its repo. Into dev, or ambiguous, it stands alone.
export function autoCopyOf(row: TrackedPr, live: readonly TrackedPr[], data = brachieHotfixes): number | undefined {
  if (row.base !== data.release && row.base !== PROD[row.repo as Repo]) return undefined;
  const roots = [...new Set(data.prs.filter((p) => p.repo === row.repo).map((p) => p.copy_of ?? p.number))].filter((root) =>
    live.some((r) => r.repo === row.repo && r.ticket === row.ticket && listedIn(row.repo, root, data).includes(r.number)));
  return roots.length === 1 ? roots[0] : undefined;
}

// The branches a fix is on: a merged PR in its group (the original, every listed copy and every auto-included copy)
// whose merge commit that branch contains. null when the feed has no live row for any PR in the group yet.
export function fixOn(pr: Pick<BrachiePr, "repo" | "number" | "copy_of">, live: readonly TrackedPr[], data = brachieHotfixes): Set<string> | null {
  const root = pr.copy_of ?? pr.number;
  const listed = listedIn(pr.repo, root, data);
  const members = live.filter((row) => row.repo === pr.repo && listed.includes(row.number))
    .concat(autoPrs(live, data).filter((row) => row.repo === pr.repo && autoCopyOf(row, live, data) === root));
  return members.length ? new Set(members.flatMap((row) => row.on)) : null;
}
