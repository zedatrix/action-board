const TICKET_ID = /^[a-z][a-z0-9]*-\d+$/i;
const ROWS_PR = /^https:\/\/github\.com\/rowshr\/(rows-backend|rows-frontend)\/pull\/([1-9]\d*)\/*(?:[?#][^\s\\]*)?$/i;

export function hotfixTicketId(value) {
  return typeof value === "string" && TICKET_ID.test(value) ? value.toUpperCase() : null;
}

export function parseHotfixPrUrl(value) {
  if (typeof value !== "string") return null;
  const match = ROWS_PR.exec(value.trim());
  if (!match) return null;
  const repo = match[1].toLowerCase();
  const number = Number(match[2]);
  if (number > 2_147_483_647) return null; // GitHub's GraphQL Int
  return { repo, number, url: `https://github.com/rowshr/${repo}/pull/${number}` };
}
