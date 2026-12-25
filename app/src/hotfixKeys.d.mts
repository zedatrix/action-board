export type HotfixRepo = "rows-backend" | "rows-frontend";
export function hotfixTicketId(value: unknown): string | null;
export function parseHotfixPrUrl(value: unknown): { repo: HotfixRepo; number: number; url: string } | null;
