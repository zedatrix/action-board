export const HOTFIX_STATE_FILE: string;
export type HotfixState = { done: Record<string, string>; dismissed: Record<string, string> };
export type HotfixAction = "done" | "dismiss" | "restore";
export function hotfixStateKey(key: unknown): string | null;
export function readHotfixState(file: string): HotfixState;
export function updateHotfixState(file: string, key: string, action: HotfixAction, now?: Date): HotfixState;
