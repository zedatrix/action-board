import { randomUUID } from "node:crypto";
import { closeSync, fchmodSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hotfixTicketId, parseHotfixPrUrl } from "../src/hotfixKeys.mjs";

export const HOTFIX_STATE_FILE = ".hotfix-board-state.json";

export function hotfixStateKey(key) {
  return hotfixTicketId(key) ?? parseHotfixPrUrl(key)?.url ?? null;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const emptyState = () => ({ done: {}, dismissed: {} });

function validMarks(marks) {
  return marks && typeof marks === "object" && !Array.isArray(marks) &&
    Object.entries(marks).every(([key, at]) =>
      hotfixStateKey(key) === key && typeof at === "string" && ISO_TIME.test(at) && Number.isFinite(Date.parse(at)));
}

export function readHotfixState(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (!validMarks(state?.done) || !validMarks(state?.dismissed)) return emptyState();
    return { done: state.done, dismissed: state.dismissed };
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT") return emptyState();
    throw error;
  }
}

// The dev server performs the read and rename synchronously so requests in the same process cannot interleave.
export function updateHotfixState(file, key, action, now = new Date()) {
  const state = readHotfixState(file);
  const bucket = action === "done" ? state.done : action === "dismiss" ? state.dismissed : null;
  const at = bucket?.[key] ?? now.toISOString();
  delete state.done[key];
  delete state.dismissed[key];
  if (bucket) bucket[key] = at;

  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, JSON.stringify(state) + "\n");
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return state;
}
