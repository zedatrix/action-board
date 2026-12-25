import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export const SETTINGS_FILE = ".settings.local.json";
export const SETTINGS = [{
  key: "LINEAR_API_KEY",
  label: "Linear API key",
  description: "Read-only Linear personal API key. Turns on the Linear hotfix rule (tickets labeled hotfix put their PRs in Hotfixes).",
  secret: true,
}];

const nonEmpty = (value) => (typeof value === "string" && value.trim() ? value : undefined);

export function readSettings(file, registry = SETTINGS) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"))?.values;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { values: {} };
    const values = Object.fromEntries(registry.flatMap(({ key }) => {
      const value = Object.hasOwn(raw, key) ? nonEmpty(raw[key]) : undefined;
      return value === undefined ? [] : [[key, value]];
    }));
    return { values };
  } catch {
    return { values: {} };
  }
}

function resolveSetting(key, values, env) {
  const stored = Object.hasOwn(values, key) ? values[key] : undefined;
  if (stored !== undefined) return { value: stored, source: "settings" };
  const fallback = Object.hasOwn(env, key) ? nonEmpty(env[key]) : undefined;
  return { value: fallback, source: fallback === undefined ? null : "env" };
}

export function getSetting(key, { file, env = process.env, registry = SETTINGS }) {
  if (!registry.some((entry) => entry.key === key)) return undefined;
  return resolveSetting(key, readSettings(file, registry).values, env).value;
}

export function settingsStatus(file, env = process.env, registry = SETTINGS) {
  const { values } = readSettings(file, registry);
  return registry.map(({ key, label, description, secret }) => {
    const { value, source } = resolveSetting(key, values, env);
    return { key, label, description, secret, set: source !== null, source, ...(!secret && value !== undefined ? { value } : {}) };
  });
}

function writeSettings(file, settings) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(settings) + "\n");
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function assertKnownKey(key, registry) {
  if (!registry.some((entry) => entry.key === key)) throw new TypeError("Unknown setting.");
}

export function saveSetting(file, key, value, registry = SETTINGS) {
  assertKnownKey(key, registry);
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > 4096 || /[\p{Cc}\u2028\u2029]/u.test(value)) {
    throw new TypeError("Enter 1 to 4096 characters without line breaks or control characters.");
  }
  const { values } = readSettings(file, registry);
  writeSettings(file, { values: { ...values, [key]: trimmed } });
}

export function clearSetting(file, key, registry = SETTINGS) {
  assertKnownKey(key, registry);
  const settings = readSettings(file, registry);
  delete settings.values[key];
  writeSettings(file, settings);
}
