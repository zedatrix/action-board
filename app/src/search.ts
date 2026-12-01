import type { Choice, Decision, Project, ProjectCounts, ProjectMilestone, Ticket, Todo } from "./data/types";
import type { PrFeedItem } from "./feedTypes";
import { PROJECT_COLUMNS, zonedTime } from "./project";
import { CI_LABEL, commentsText, openReasons, reviewerLine } from "./prFeed";
import { effectivePriority, PRIORITY_LABEL } from "./priority";
import type { PrRow } from "./prs";
import type { TabKey } from "./tabKeys";

export type TabId = "board" | "prs" | "project";
export const SEARCH_KINDS = [
  "decision", "pr", "feed-pr", "ticket", "todo", "milestone", "project-total", "project-overview",
] as const;
type SearchKind = typeof SEARCH_KINDS[number];
type SearchId = SearchKind | `${SearchKind}:${string}`;
export type SearchLocation = { tab: TabId; id: SearchId; section: string };
type Field = string | number | null | undefined;
export type SearchEntry = SearchLocation & { title: string; fields: Field[] };
type IndexedEntry = SearchLocation & { title: string; fields: string[]; text: string };

export const searchId = (kind: SearchKind, id?: string): SearchId => id === undefined ? kind : `${kind}:${id}`;
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

export function buildIndex(sources: readonly SearchEntry[]): IndexedEntry[] {
  return sources.map(({ fields, title, ...location }) => {
    const cleaned = fields.filter((field) => field != null).map((field) => normalize(String(field))).filter(Boolean);
    const name = normalize(title);
    return { ...location, title: name, fields: cleaned, text: [name, ...cleaned].join(" ").toLowerCase() };
  });
}

export function search(index: readonly IndexedEntry[], query: string) {
  const words = normalize(query).toLowerCase().split(" ").filter(Boolean);
  if (!words.length) return [];
  return index.filter((entry) => words.every((word) => entry.text.includes(word))).map((entry) => {
    let best = "";
    let score = 0;
    let position = 0;
    for (const field of entry.fields) {
      const lower = field.toLowerCase();
      const matches = words.map((word) => lower.indexOf(word)).filter((i) => i >= 0);
      if (matches.length <= score) continue;
      best = field;
      score = matches.length;
      position = Math.min(...matches);
    }
    const text = best || entry.fields[0] || entry.title;
    const start = Math.max(0, position - 40);
    const end = start + 135;
    const snippet = (start ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
    return { id: entry.id, tab: entry.tab, section: entry.section, title: entry.title, snippet };
  });
}

export function isSearchHotkey(e: TabKey, mac: boolean): boolean {
  return e.key.toLowerCase() === "k" && !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
}

export const DECISION_SECTIONS = ["Needs you", "Decision history"] as const;
export const [NEEDS_YOU, DECISION_HISTORY] = DECISION_SECTIONS;
export const ADDITIONAL_PRS = "Additional GitHub PRs";

export function decisionEntry(d: Decision, answer: Choice | undefined = d.answer): SearchEntry {
  return {
    tab: "board", id: searchId("decision", d.id), section: answer ? DECISION_HISTORY : NEEDS_YOU,
    title: d.title?.trim() || d.question,
    fields: [
      d.question, d.context, ...(d.details ?? []).flatMap((detail) => typeof detail === "string" ? [detail] : [detail.label, ...detail.items]),
      d.what_happens_after, ...d.options.map((option) => option.label), d.link, d.card_ref, d.blocks, PRIORITY_LABEL[effectivePriority(d)],
      ...(Array.isArray(answer?.answer_label) ? answer.answer_label : [answer?.answer_label]),
    ],
  };
}

function feedFields(pr: PrFeedItem): Field[] {
  return [
    pr.title, pr.link, pr.repo, pr.number, `#${pr.number}`, pr.author, pr.base, pr.head, pr.review_decision,
    ...openReasons(pr), pr.ci !== "none" ? CI_LABEL[pr.ci] : undefined,
    ...pr.labels.map((label) => label.name), pr.comments > 0 ? commentsText(pr.comments) : undefined,
    pr.additions + pr.deletions > 0 ? `+${pr.additions} −${pr.deletions} ${pr.additions} lines added, ${pr.deletions} removed` : undefined,
    ...pr.reviewers.flatMap((reviewer) => [reviewer.login, reviewerLine(reviewer)]),
    ...pr.unresolved.flatMap((thread) => [thread.author || "someone", thread.path || "the PR", thread.body, thread.url]),
  ];
}

export function prEntry(key: string, section: string, row: PrRow, display: Field[]): SearchEntry {
  const pr = row.item;
  const linkParts = pr.link?.match(/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/i);
  return {
    tab: "prs", id: searchId("pr", key), section, title: pr.title,
    fields: [
      pr.who, row.origin === "others" ? row.item.author : undefined, pr.link, pr.base, pr.head,
      linkParts?.[1], linkParts?.[2], linkParts && `#${linkParts[2]}`, ...display, ...(row.feed ? feedFields(row.feed) : []),
    ],
  };
}

export function additionalPrEntry(key: string, pr: PrFeedItem): SearchEntry {
  return { tab: "prs", id: searchId("feed-pr", key), section: ADDITIONAL_PRS, title: pr.title, fields: feedFields(pr) };
}

export function ticketEntry(key: string, ticket: Ticket, display: Field[] = []): SearchEntry {
  return {
    tab: "prs", id: searchId("ticket", key), section: "Tickets with no PR yet", title: ticket.title,
    fields: [ticket.id, ticket.status, ticket.link, ...display],
  };
}

export function todoEntry(todo: Todo): SearchEntry {
  return {
    tab: "board", id: searchId("todo", todo.id), section: todo.done_at ? "Done to-dos" : "To-do",
    title: todo.name, fields: [
      todo.description, todo.priority, todo.due?.date, todo.due?.time, ...todo.comments.flatMap((comment) => [comment.author, comment.text]),
    ],
  };
}

const countFields = (counts: ProjectCounts) => PROJECT_COLUMNS.map(({ key, label }) => `${label} ${counts[key]}`);

export function milestoneEntry(m: ProjectMilestone): SearchEntry {
  return {
    tab: "project", id: searchId("milestone", m.id), section: "Milestones", title: `${m.key} ${m.title}`,
    fields: [m.id, m.url, ...countFields(m)],
  };
}

export function projectTotalEntry(totals: ProjectCounts): SearchEntry {
  return { tab: "project", id: searchId("project-total"), section: "Milestones", title: "All milestones", fields: countFields(totals) };
}

export function projectOverviewEntry({ title, parent, updated_at }: Project, note: string): SearchEntry {
  return {
    tab: "project", id: searchId("project-overview"), section: "Milestones", title,
    fields: [parent.id, parent.url, zonedTime(updated_at), note],
  };
}
