import { testableSince } from "./testable";

const SCOPES = {
  all_work: "All work paused (no pushes, sessions, reviews or merges)",
  reruns_only: "CI reruns only",
  undraft_only: "No undraft, ready label or reviewer requests",
  do_not_touch: "Do not touch at all",
  no_merge: "No merge or deploy (Ethan merges)",
};

export type Hold = {
  id: string | number;
  repo: "rows-backend" | "rows-frontend" | "linear" | "";
  pr_or_ticket: string;
  plain_name: string;
  scope: keyof typeof SCOPES;
  set_by: string;
  ethan_quote: string;
  ethan_quote_at: string;
  set_at: string;
  expires_or_condition: string;
  status: "active" | "lifted";
  lifted_by: string | null;
  lifted_at: string | null;
  lift_quote: string | null;
  lift_source: "chat" | "board_tap" | null;
};

export const scopeText = (scope: Hold["scope"]): string => SCOPES[scope];

export function refLabel({ repo, pr_or_ticket }: Pick<Hold, "repo" | "pr_or_ticket">): string {
  if (!/^#?\d+$/.test(pr_or_ticket)) return pr_or_ticket;
  const pr = pr_or_ticket.replace(/^#/, "");
  if (repo === "rows-backend") return `BE #${pr}`;
  if (repo === "rows-frontend") return `FE #${pr}`;
  return pr_or_ticket;
}

export const etLabel = testableSince;

const HOLDS_PATH = "/__ab/holds";

async function requestHolds(path: string, init?: RequestInit) {
  const response = await fetch(path, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
  return body;
}

export async function fetchHolds(signal?: AbortSignal): Promise<Hold[]> {
  const body = await requestHolds(HOLDS_PATH, { signal, cache: "no-store" });
  if (!Array.isArray(body?.holds)) throw new Error("Invalid holds response.");
  return body.holds;
}

export async function liftHold(id: Hold["id"]): Promise<Hold> {
  return (await requestHolds(`${HOLDS_PATH}/${id}/lift`, { method: "POST" })).hold;
}
