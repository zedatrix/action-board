import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runCommand } from "./run-command";

// The link guard on `ab raise`, run with the real bin/ab.mjs against a temp copy of board.ts (never the real one).
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ab-link-guard-"));
const file = join(dir, "app/src/data/board.ts");
const gh = join(dir, "gh");
mkdirSync(join(dir, "app/src/data"), { recursive: true });
writeFileSync(gh, `#!/bin/sh
case "$1 $2" in
  "pr view") echo '{"state":"OPEN"}' ;;
  "pr list") echo '[]' ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
beforeEach(() => copyFileSync(join(ROOT, "app/src/data/board.ts"), file));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const A = "/* BOARD-JSON-START */";
const Z = "/* BOARD-JSON-END */";
const ab = (...args: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env, AB_GH: gh, AB_FILE: file, AB_NO_SERVER: "1" };
  delete env.AB_URL;
  return runCommand("node", [join(ROOT, "bin/ab.mjs"), ...args], { env });
};
const find = (id: string) => {
  const s = readFileSync(file, "utf8");
  return JSON.parse(s.slice(s.indexOf(A) + A.length, s.indexOf(Z))).decisions.find((d: { id: string }) => d.id === id);
};
const card = (id: string, card_ref: string | null, link?: unknown) => JSON.stringify({
  id, title: "Link guard card", card_ref, ...(link === undefined ? {} : { link }),
  context: "Test card for the link guard, standing in for a real PR or ticket that needs a call.",
  question: "Ship the link guard test card?", what_happens_after: "Nothing real.",
  options: [{ id: "a", label: "A" }], blocking: false, checked_against: ["app/test/link-guard.test.ts"],
});

const GH = "link must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got";
const LN = "link must be a Linear issue URL of the form https://linear.app/rows/issue/<KEY-N>, got";
const refusals: [string, string | null, string | undefined, string][] = [
  ["http:// GitHub link", null, "http://github.com/ROWSHR/rows-frontend/pull/1550", `${GH} http://github.com/ROWSHR/rows-frontend/pull/1550 (it must use https://)`],
  ["GitHub link, other org", null, "https://github.com/evilcorp/rows-frontend/pull/1550", `${GH} https://github.com/evilcorp/rows-frontend/pull/1550 (the org must be ROWSHR, not evilcorp)`],
  ["GitHub issues/ path", null, "https://github.com/ROWSHR/rows-frontend/issues/1550", `${GH} https://github.com/ROWSHR/rows-frontend/issues/1550 (it must be a /pull/ URL, not /issues/)`],
  ["GitHub tree/ path", null, "https://github.com/ROWSHR/rows-frontend/tree/main", `${GH} https://github.com/ROWSHR/rows-frontend/tree/main (it must be a /pull/ URL, not /tree/)`],
  ["GitHub link, no PR number", null, "https://github.com/ROWSHR/rows-frontend/pull/", `${GH} https://github.com/ROWSHR/rows-frontend/pull/ (the PR number is missing)`],
  ["Linear wrong workspace", null, "https://linear.app/acme/issue/ROWS-5054", `${LN} https://linear.app/acme/issue/ROWS-5054 (the workspace must be rows, not acme)`],
  ["look-alike github.com.evil.io", null, "https://github.com.evil.io/ROWSHR/rows-frontend/pull/1550", `${GH} https://github.com.evil.io/ROWSHR/rows-frontend/pull/1550 (the host must be exactly github.com)`],
  ["look-alike linear.app@x", null, "https://linear.app@evil.io/rows/issue/ROWS-5054", `${LN} a URL with user:password@ (it has credentials before the host)`],
  ["bad card_ref URL, no link", "https://github.com/ROWSHR/rows-frontend/issues/1550", undefined, "card_ref must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got https://github.com/ROWSHR/rows-frontend/issues/1550 (it must be a /pull/ URL, not /issues/)"],
  ["PR number mismatch", "#1550", "https://github.com/ROWSHR/rows-frontend/pull/1986", "link PR number 1986 does not match card_ref #1550"],
  ["repo mismatch", "rows-backend#1550", "https://github.com/ROWSHR/rows-frontend/pull/1550", "link repo rows-frontend does not match card_ref rows-backend#1550"],
  ["kind mismatch (PR ref, Linear link)", "#1550", "https://linear.app/rows/issue/ROWS-1550", "link is a Linear issue URL but card_ref #1550 is a PR; use https://github.com/ROWSHR/<repo>/pull/1550"],
  ["kind mismatch (ticket ref, PR link)", "ROWS-5054", "https://github.com/ROWSHR/rows-frontend/pull/1550", "link is a GitHub PR URL but card_ref ROWS-5054 is a ticket; use https://linear.app/rows/issue/ROWS-5054"],
  ["ticket key mismatch", "ROWS-5054", "https://linear.app/rows/issue/ROWS-5055", "link ticket ROWS-5055 does not match card_ref ROWS-5054"],
  ["bare ref, non-PR link", "#1550", "https://example.com/pr/1550", "link must be a PR or issue URL: use https://github.com/ROWSHR/<repo>/pull/<number> or https://linear.app/rows/issue/<KEY-N>"],
];
const allowed: [string, string | null, string | undefined][] = [
  ["good PR URL", "rows-frontend#1550", "https://github.com/ROWSHR/rows-frontend/pull/1550"],
  ["good PR URL with /files?x#y", "#1550", "https://github.com/ROWSHR/rows-frontend/pull/1550/files?w=1#top"],
  ["good Linear URL (rowsone)", "rows-5054", "https://linear.app/rowsone/issue/ROWS-5054/emergency-contact"],
  ["good Linear URL (rows)", "ROWS-5054", "https://linear.app/rows/issue/ROWS-5054"],
  ["bare PR ref, no link", "rows-frontend#1550", undefined],
  ["ticket key, no link", "ROWS-4382", undefined],
  ["null card_ref, no link", null, undefined],
  ["plain-words card_ref", "Coolify preview", undefined],
  ["URL on another host", "https://rowsone.slack.com/archives/D1/p1", undefined],
  ["link only (fills card_ref)", null, "https://github.com/ROWSHR/rows-backend/pull/1764"],
];

describe("ab raise link guard", () => {
  it.each(refusals)("refuses %s: exit 2, the message, board.ts byte-identical", (_name, ref, link, msg) => {
    const before = readFileSync(file);
    const r = ab("raise", card("t-lg-bad", ref, link));
    expect(r.status).toBe(2);
    const expected = msg.startsWith("link must be ") ? `law q: ${msg} (NO DECISION CARD WITHOUT ITS LINK)` : msg;
    expect(r.err).toBe(`ab: raise: ${expected}\n`);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it.each(allowed)("allows %s", (name, ref, link) => {
    const id = "t-lg-" + name.replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/-+$/, "");
    const r = ab("raise", card(id, ref, link));
    expect([r.status, r.err]).toEqual([0, ""]);
    const d = find(id);
    expect(d.card_ref).toBe(ref ?? link ?? null);
    if (link === undefined) expect(d).not.toHaveProperty("link");
    else expect(d.link).toBe(link);
    expect(JSON.parse(r.out).card.link).toBe(link ?? ref);
  });

  it("validates a re-raise of an existing card too", () => {
    expect(ab("raise", card("t-lg-reraise", "#1550", "https://github.com/ROWSHR/rows-frontend/pull/1550")).status).toBe(0);
    const before = readFileSync(file);
    const r = ab("raise", card("t-lg-reraise", "#1550", "https://github.com/ROWSHR/rows-frontend/pull/1986"));
    expect(r.status).toBe(2);
    expect(r.err).toBe("ab: raise: link PR number 1986 does not match card_ref #1550\n");
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(find("t-lg-reraise").link).toBe("https://github.com/ROWSHR/rows-frontend/pull/1550");
  });

  it("refuses a link that is not a non-blank string", () => {
    for (const link of [1550, "  ", ["x"], null]) {
      const before = readFileSync(file);
      const r = ab("raise", card("t-lg-type", null, link));
      expect(r.status).toBe(2);
      expect(r.err).toMatch(/^ab: raise: law q: link must be a PR or issue URL/);
      expect(readFileSync(file).equals(before)).toBe(true);
    }
  });

  it("leaves lint clean with link stored on cards", () => {
    expect(ab("raise", card("t-lg-lint", "#1550", "https://github.com/ROWSHR/rows-frontend/pull/1550")).status).toBe(0);
    const r = ab("lint");
    expect(r.status).toBe(0);
    expect(JSON.parse(r.out).failing).toEqual([]);
  });
});
