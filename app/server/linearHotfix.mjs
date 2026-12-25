import { hotfixTicketId, parseHotfixPrUrl } from "../src/hotfixKeys.mjs";
import { isHotfixLabel } from "../src/hotfixLabels.mjs";

export const HOTFIX_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;

const QUERY = `query HotfixIssues($cursor: String, $completedAfter: DateTimeOrDuration!) {
  issues(first: 100, after: $cursor, filter: {
    labels: { some: { name: { containsIgnoreCase: "hot" } } }
    state: { type: { neq: "canceled" } }
    or: [
      { state: { type: { nin: ["completed", "canceled"] } } },
      { completedAt: { gt: $completedAfter } }
    ]
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      identifier url title completedAt
      state { name type }
      attachments(first: 50) { nodes { url sourceType } }
      labels(first: 100, filter: { name: { containsIgnoreCase: "hot" } }) { nodes { name } }
    }
  }
}`;

async function fetchPage(apiKey, fetchImpl, cursor, completedAfter) {
  let response;
  try {
    response = await fetchImpl("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { cursor, completedAfter } }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Transport errors can include request details. Only emit messages we control.
    throw new Error("request failed");
  }
  if (!response?.ok) {
    throw new Error(Number.isInteger(response?.status) ? `HTTP ${response.status}` : "invalid HTTP response");
  }

  const body = await response.json().catch(() => null);
  if (body?.errors?.length) throw new Error("GraphQL returned errors");
  const issues = body?.data?.issues;
  if (!Array.isArray(issues?.nodes) || typeof issues.pageInfo?.hasNextPage !== "boolean") {
    throw new Error("invalid issues response");
  }
  return issues;
}

export async function fetchLinearHotfixTickets({ apiKey, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  if (!apiKey) return [];

  const tickets = new Map();
  const cutoff = now().getTime() - HOTFIX_LOOKBACK_MS;
  const completedAfter = new Date(cutoff).toISOString();
  let cursor = null;
  for (let page = 0; page < 5; page++) {
    const { nodes, pageInfo } = await fetchPage(apiKey, fetchImpl, cursor, completedAfter);
    for (const issue of nodes) {
      const id = hotfixTicketId(issue?.identifier);
      const state = issue?.state?.type;
      const completed = state === "completed";
      if (state === "canceled" || (completed && !(Date.parse(issue.completedAt) > cutoff))) continue;
      if (id &&
          Array.isArray(issue.labels?.nodes) && issue.labels.nodes.some((label) => isHotfixLabel(label?.name))) {
        const attachments = issue.attachments?.nodes;
        const prUrls = new Set();
        for (const attachment of Array.isArray(attachments) ? attachments : []) {
          const pr = parseHotfixPrUrl(attachment?.url);
          if (pr) prUrls.add(pr.url);
        }
        tickets.set(id, {
          id,
          url: typeof issue.url === "string" ? issue.url : "",
          title: typeof issue.title === "string" ? issue.title : "",
          status: typeof issue.state?.name === "string" ? issue.state.name : "",
          completed,
          prUrls: [...prUrls],
        });
      }
    }
    if (!pageInfo.hasNextPage) break;
    const next = pageInfo.endCursor;
    if (typeof next !== "string" || !next || next === cursor) throw new Error("invalid issues cursor");
    cursor = next;
  }
  return [...tickets.values()];
}

export function linearHotfixIds(tickets) {
  return new Set(tickets.map(({ id }) => id));
}

export async function fetchLinearHotfixIds(options) {
  return linearHotfixIds(await fetchLinearHotfixTickets(options));
}
