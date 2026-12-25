import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SETTINGS, SETTINGS_FILE, clearSetting, getSetting, readSettings, saveSetting, settingsStatus } from "../server/settings.mjs";

const key = "LINEAR_API_KEY";
let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ab-settings-"));
  file = join(dir, SETTINGS_FILE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("settings storage", () => {
  it("saves, replaces and clears secrets with the settings file taking precedence", () => {
    const env = { [key]: "env-secret" };
    expect(getSetting(key, { file, env: {} })).toBeUndefined();
    expect(settingsStatus(file, env)).toEqual([{ ...SETTINGS[0], set: true, source: "env" }]);
    saveSetting(file, key, "  saved-secret  ");
    expect(readSettings(file)).toEqual({ values: { [key]: "saved-secret" } });
    expect(getSetting(key, { file, env })).toBe("saved-secret");
    const status = settingsStatus(file, env);
    expect(status).toEqual([{ ...SETTINGS[0], set: true, source: "settings" }]);
    expect(status[0]).not.toHaveProperty("value");
    expect(JSON.stringify(status)).not.toContain("saved-secret");
    saveSetting(file, key, "replacement-secret");
    expect(getSetting(key, { file, env })).toBe("replacement-secret");
    clearSetting(file, key);
    expect(readSettings(file)).toEqual({ values: {} });
    expect(getSetting(key, { file, env })).toBe("env-secret");
    expect(settingsStatus(file, {})).toEqual([{ ...SETTINGS[0], set: false, source: null }]);
  });

  it("writes atomically in the same directory with mode 0600 and drops unknown keys", () => {
    const dirMode = statSync(dir).mode & 0o777;
    saveSetting(file, key, "first");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(file, JSON.stringify({ values: { UNKNOWN: "ignore", [key]: "old" } }));
    chmodSync(file, 0o644);
    expect(readSettings(file)).toEqual({ values: { [key]: "old" } });
    expect(getSetting("UNKNOWN", { file, env: { UNKNOWN: "ignore" } })).toBeUndefined();
    saveSetting(file, key, "new");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(dirMode);
    expect(readdirSync(dir)).toEqual([SETTINGS_FILE]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ values: { [key]: "new" } });
  });

  it("treats missing, malformed and unreadable files as empty", () => {
    expect(readSettings(file)).toEqual({ values: {} });
    for (const content of ["{", "null", "[]", '{"values":null}', '{"values":{"LINEAR_API_KEY":12}}']) {
      writeFileSync(file, content);
      expect(readSettings(file)).toEqual({ values: {} });
      expect(getSetting(key, { file, env: { [key]: "fallback" } })).toBe("fallback");
    }
    rmSync(file);
    mkdirSync(file);
    expect(readSettings(file)).toEqual({ values: {} });
    expect(() => saveSetting(file, key, "new")).toThrow();
    expect(readdirSync(dir)).toEqual([SETTINGS_FILE]);
  });

  it("rejects unknown keys and invalid values", () => {
    expect(() => saveSetting(file, "UNKNOWN", "value")).toThrow("Unknown setting.");
    expect(() => clearSetting(file, "UNKNOWN")).toThrow("Unknown setting.");
    for (const value of ["", " ", "one\ntwo", "value\r", "\tvalue", "one\u0000two", "one\u2028two", "x".repeat(4097), 12, null]) {
      expect(() => saveSetting(file, key, value)).toThrow(/without line breaks or control characters/);
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it("exposes values for an injected non-secret setting", () => {
    const entry = { key: "BOARD_TITLE", label: "Board title", description: "Title of the board.", secret: false };
    const registry = [...SETTINGS, entry];
    const env = { [entry.key]: "From environment" };
    expect(settingsStatus(file, env, registry)[1]).toEqual({ ...entry, set: true, source: "env", value: "From environment" });
    saveSetting(file, key, "secret", registry);
    saveSetting(file, entry.key, "From file", registry);
    expect(settingsStatus(file, env, registry)[1]).toEqual({ ...entry, set: true, source: "settings", value: "From file" });
    clearSetting(file, entry.key, registry);
    expect(readSettings(file, registry)).toEqual({ values: { [key]: "secret" } });
    expect(settingsStatus(file, {}, registry)[1]).toEqual({ ...entry, set: false, source: null });
  });
});
