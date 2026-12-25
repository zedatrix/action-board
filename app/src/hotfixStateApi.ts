export const HOTFIX_STATE_ROUTE = "/__ab/hotfix/state";

export type HotfixClearAction = "done" | "dismiss";
export type HotfixStateKeys = { done: string[]; dismissed: string[] };
