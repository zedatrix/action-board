export const SETTINGS_FILE: string;
export type Setting = { key: string; label: string; description: string; secret: boolean };
export type SettingStatus = Setting & { set: boolean; source: "settings" | "env" | null; value?: string };
export const SETTINGS: readonly Setting[];
export function readSettings(file: string, registry?: readonly Setting[]): { values: Record<string, string> };
export function getSetting(key: string, options: { file: string; env?: NodeJS.ProcessEnv; registry?: readonly Setting[] }): string | undefined;
export function settingsStatus(file: string, env?: NodeJS.ProcessEnv, registry?: readonly Setting[]): SettingStatus[];
export function saveSetting(file: string, key: unknown, value: unknown, registry?: readonly Setting[]): void;
export function clearSetting(file: string, key: unknown, registry?: readonly Setting[]): void;
