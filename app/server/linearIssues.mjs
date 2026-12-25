import { parseHotfixPrUrl } from "../src/hotfixKeys.mjs";

const ID = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const ISSUE_URL = /^https:\/\/linear\.app\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/[^\s\\?#]*)?$/i;
const OPEN = (state) => state?.type !== "completed" && state?.type !== "canceled";

export function linearIssueId(url) {
  if (typeof url !== "string" || /[\s\\]/.test(url)) return null;
  return ISSUE_URL.exec(url)?.[1].toUpperCase() ?? null;
}

// The tracked tickets of a project tab (TrackedTicket in src/feedTypes.ts), one aliased issue(id:) per id.
// An unknown id is skipped. Errors only carry messages written here, never the key or request.
export async function fetchLinearIssues({ apiKey, ids, fetchImpl = globalThis.fetch }) {
  const valid = [...new Set(ids.filter((id) => typeof id === "string" && ID.test(id)))];
  if (!apiKey || !valid.length) return [];

  const fields = valid.map((id, i) => `i${i}: issue(id: "${id}") { identifier url title priorityLabel state { name type } assignee { name }
    inverseRelations(first: 50) { nodes { type issue { identifier state { type } } } }
    attachments(first: 50) { nodes { url } } }`);
  let response;
  try {
    response = await fetchImpl("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query: `query { ${fields.join(" ")} }` }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("request failed");
  }
  if (!response?.ok) {
    throw new Error(Number.isInteger(response?.status) ? `HTTP ${response.status}` : "invalid HTTP response");
  }

  const body = await response.json().catch(() => null);
  if (body?.errors?.length) throw new Error("GraphQL returned errors");
  const data = body?.data;
  if (!data || typeof data !== "object") throw new Error("invalid issues response");
  const issues = [];
  for (const i of valid.keys()) {
    const issue = data[`i${i}`];
    if (issue == null) continue;
    if (typeof issue.identifier !== "string" || !ID.test(issue.identifier) || typeof issue.url !== "string" ||
        typeof issue.title !== "string" || typeof issue.state?.name !== "string" || typeof issue.state?.type !== "string") {
      throw new Error("invalid issues response");
    }
    const blockers = (issue.inverseRelations?.nodes ?? []).filter((r) => r?.type === "blocks" && OPEN(r.issue?.state));
    const prs = (issue.attachments?.nodes ?? []).map((a) => parseHotfixPrUrl(a?.url)?.url).filter(Boolean);
    issues.push({
      id: issue.identifier, url: issue.url, title: issue.title, status: issue.state.name, status_type: issue.state.type,
      assignee: typeof issue.assignee?.name === "string" ? issue.assignee.name : "",
      priority: typeof issue.priorityLabel === "string" ? issue.priorityLabel : "",
      blocked_by: blockers.map((r) => String(r.issue.identifier)),
      prs: [...new Set(prs)],
    });
  }
  return issues;
}
