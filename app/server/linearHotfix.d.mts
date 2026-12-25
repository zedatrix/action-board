export type LinearHotfixTicket = { id: string; url: string; title: string; status: string; completed: boolean; prUrls: string[] };

type LinearOptions = {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

export const HOTFIX_LOOKBACK_MS: number;
export function fetchLinearHotfixTickets(options: LinearOptions): Promise<LinearHotfixTicket[]>;
export function linearHotfixIds(tickets: readonly LinearHotfixTicket[]): Set<string>;
export function fetchLinearHotfixIds(options: LinearOptions): Promise<Set<string>>;
