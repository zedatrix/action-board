import { readFileSync } from "node:fs";

export const HOTFIX_PINS_FILE = ".hotfix-pins.json";

export function parseHotfixPin(value) {
  const match = typeof value === "string" &&
    /^https:\/\/github\.com\/([a-z\d-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\/?(?:[?#].*)?$/i.exec(value.trim());
  if (!match) return null;
  const [, owner, repo, digits] = match;
  const number = Number(digits);
  if (repo === "." || repo === ".." || number > 2147483647) return null;
  return { url: `https://github.com/${owner}/${repo}/pull/${number}`, owner, repo, number };
}

export function readHotfixPins(file) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  if (!Array.isArray(raw)) throw new Error("expected an array of GitHub PR URLs");
  const pins = new Map();
  for (const value of raw) {
    const pin = parseHotfixPin(value);
    if (!pin) throw new Error("invalid GitHub PR URL in pins file");
    pins.set(pin.url.toLowerCase(), pin);
  }
  return [...pins.values()];
}
