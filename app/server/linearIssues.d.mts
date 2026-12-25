import type { TrackedTicket } from "../src/feedTypes";

export function linearIssueId(url: unknown): string | null;
export function fetchLinearIssues(options: { apiKey?: string; ids: readonly string[]; fetchImpl?: typeof fetch }): Promise<TrackedTicket[]>;
