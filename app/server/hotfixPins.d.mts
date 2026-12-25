export const HOTFIX_PINS_FILE: string;
export type HotfixPin = { url: string; owner: string; repo: string; number: number };
export function parseHotfixPin(value: unknown): HotfixPin | null;
export function readHotfixPins(file: string): HotfixPin[];
