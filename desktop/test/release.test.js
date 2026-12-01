const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { before, test } = require("node:test");
const { runInNewContext } = require("node:vm");

const { verifyStamp } = require("../release-gate.mjs");
let checkVisible, extractDecisionSections, extractSearchKinds, formatResult;
before(async () => {
  ({ checkVisible, extractDecisionSections, extractSearchKinds, formatResult } = await import("../release-smoke.mjs"));
});

test("extracts the declared search kinds, including singletons and future entries", () => {
  assert.deepEqual(extractSearchKinds(`
    export const SEARCH_KINDS = [
      "decision", 'feed-pr', "project-total", "future-kind",
    ] as const;
    searchId("decision", d.id);
  `), ["decision", "feed-pr", "project-total", "future-kind"]);
  assert.throws(() => extractSearchKinds(""), /No search kinds/);
  assert.throws(() => extractSearchKinds('export const SEARCH_KINDS = [kind]'), /Invalid SEARCH_KINDS/);
  assert.throws(() => extractSearchKinds('export const SEARCH_KINDS = ["pr", "pr"]'), /duplicate/);
});

test("the app's actual search source declares each existing kind", () => {
  const source = readFileSync(join(__dirname, "../../app/src/search.ts"), "utf8");
  const kinds = extractSearchKinds(source);
  for (const kind of ["decision", "pr", "feed-pr", "ticket", "todo", "milestone", "project-total", "project-overview"]) {
    assert(kinds.includes(kind), `Missing ${kind}`);
  }
});

test("reads the decision section labels from the app's search source", () => {
  const source = readFileSync(join(__dirname, "../../app/src/search.ts"), "utf8");
  assert.deepEqual(extractDecisionSections(source), ["Needs you", "Decision history"]);
});

test("visible text can differ from the query in case and whitespace", () => {
  const item = {
    innerText: "  WEBSITE\n\t RELAUNCH  ",
    checkVisibility: () => true,
    getClientRects: () => [{}],
  };
  const panel = { hidden: false, querySelector: () => item };
  const document = {
    body: item,
    getElementById: (id) => id === "root" ? { children: [panel], innerText: item.innerText } : panel,
  };
  const visible = runInNewContext(`(${checkVisible})`, { document });
  assert.equal(visible(".search-highlight", "Website Relaunch", "project"), true);
  panel.hidden = true;
  assert.equal(visible(".search-highlight", "Website Relaunch", "project"), false);
});

test("formats a single PASS or FAIL line with the failure reason and screenshot path", () => {
  assert.equal(formatResult("3a", "Search decision"), "PASS 3a Search decision");
  assert.equal(formatResult("3a", "Search decision", {
    reason: "Missing\n search result", screenshot: "/tmp/example path/3a.png",
  }), "FAIL 3a Search decision: Missing search result screenshot=/tmp/example path/3a.png");
});

test("the install gate rejects missing, malformed or stale stamps", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "action-board-gate-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stamp = join(dir, "SMOKE-PASS");
  const asar = join(dir, "app.asar");
  const head = "b".repeat(40);
  writeFileSync(asar, "packaged app");
  const sha256 = createHash("sha256").update("packaged app").digest("hex");

  assert.throws(() => verifyStamp(stamp, asar, head), /Missing SMOKE-PASS/);
  writeFileSync(stamp, "{");
  assert.throws(() => verifyStamp(stamp, asar, head), /Invalid SMOKE-PASS/);
  writeFileSync(stamp, JSON.stringify({ head, sha256 }));
  assert.doesNotThrow(() => verifyStamp(stamp, asar, head));
  assert.throws(() => verifyStamp(stamp, asar, "c".repeat(40)), /does not match git HEAD/);
  writeFileSync(asar, "different packaged app");
  assert.throws(() => verifyStamp(stamp, asar, head), /does not match app.asar/);
});
