import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { collectSources, evaluateSections, exitCode, formatResult, run } from "../section-check.mjs";

function baseline() {
  return {
    sources: {
      feed: {
        linear: { enabled: true },
        github: { ok: true },
        hotfix_tickets: [{ id: "a" }, { id: "b" }, { id: "c" }],
        prs: [{ link: "https://github.com/ROWSHR/rows-backend/pull/1", base: "dev" }],
        tier3_reviews: [{ ethan: "needed" }, { ethan: "approved" }],
      },
      board: { decisions: [{}, { answer: {} }], glance: { tickets: [{}] } },
      todos: { items: [{}] },
      settings: {
        settings: [
          { key: "LINEAR_API_KEY", set: true, source: "env" },
          { key: "GITHUB_TOKEN", set: true, source: "env" },
        ],
      },
      hotfixState: {},
    },
    rendered: {
      "board/needs-you": { rows: 1 },
      "board/todos": { rows: 1 },
      "prs/hotfixes": { rows: 3 },
      "tier3/reviews": { rows: 1 },
      "prs/pull-requests": { rows: 5 },
      "prs/tickets": { rows: 1 },
      "payroll/prs": { rows: 0 },
      "documents/prs": { rows: 0 },
      "project/payroll-testable": { rows: 1, headingCount: 1 },
      "project/documents-testable": { rows: 1, headingCount: 1 },
    },
  };
}

const evaluate = ({ sources, rendered }) => evaluateSections(sources, rendered);
const resultFor = (results, section) => results.find((entry) => entry.section === section);

function assertFailure(results, section, reason) {
  const result = resultFor(results, section);
  assert.equal(result?.status, "fail", section);
  assert.match(result.reason, reason);
  assert.equal(exitCode(results), 1);
}

test("healthy board passes every check", () => {
  const results = evaluate(baseline());
  assert.equal(results.length, 12);
  assert.ok(results.every(({ status }) => status === "pass"));
  assert.equal(exitCode(results), 0);
});

test("disabled Linear fails with a configuration diagnostic", () => {
  const fixture = baseline();
  fixture.sources.feed.linear = { enabled: false };
  assertFailure(evaluate(fixture), "prs/hotfixes",
    /^Linear is not configured \(feed\.linear\.enabled is false; LINEAR_API_KEY missing\)$/);
});

test("missing Linear metadata fails with a configuration diagnostic", () => {
  const fixture = baseline();
  delete fixture.sources.feed.linear;
  assertFailure(evaluate(fixture), "prs/hotfixes", /LINEAR_API_KEY missing/);
});

test("configured Linear with a feed error fails", () => {
  const fixture = baseline();
  fixture.sources.feed.linear.error = "request timed out";
  assertFailure(evaluate(fixture), "prs/hotfixes", /^Linear feed error: request timed out$/);
});

test("missing Linear key fails the hotfix and settings checks", () => {
  const fixture = baseline();
  fixture.sources.settings.settings[0].set = false;
  const results = evaluate(fixture);
  assertFailure(results, "prs/hotfixes", /LINEAR_API_KEY missing/);
  assertFailure(results, "settings/LINEAR_API_KEY", /^LINEAR_API_KEY is not set \(source: env\)$/);
});

test("empty hotfix render fails until all source tickets are hidden", () => {
  const fixture = baseline();
  fixture.rendered["prs/hotfixes"].rows = 0;
  assertFailure(evaluate(fixture), "prs/hotfixes", /renders empty \(0 rendered of 3 source rows\)/);

  fixture.sources.hotfixState = { hidden: ["a"], cleared: { b: "timestamp" }, dismissed: ["c"] };
  const results = evaluate(fixture);
  assert.equal(formatResult(resultFor(results, "prs/hotfixes")), "PASS prs/hotfixes -- empty source, empty render");
  assert.equal(exitCode(results), 0);
});

test("Tier 3 checks the reviews that need Ethan", () => {
  const fixture = baseline();
  fixture.rendered["tier3/reviews"].rows = 0;
  assertFailure(evaluate(fixture), "tier3/reviews", /renders empty \(0 rendered of 1 source rows\)/);
  fixture.sources.feed.tier3_reviews = [{ ethan: "approved" }];
  assert.equal(formatResult(resultFor(evaluate(fixture), "tier3/reviews")), "PASS tier3/reviews -- empty source, empty render");
});

test("Tier 3 reports stale or missing feed data when GitHub is healthy", () => {
  const fixture = baseline();
  fixture.sources.feed.tier3_error = "search timed out";
  assertFailure(evaluate(fixture), "tier3/reviews", /^Tier 3 feed error: search timed out$/);
  delete fixture.sources.feed.tier3_error;
  delete fixture.sources.feed.tier3_reviews;
  assertFailure(evaluate(fixture), "tier3/reviews", /^Tier 3 data not loaded yet$/);
  fixture.sources.feed.github.ok = false;
  assert.notEqual(resultFor(evaluate(fixture), "tier3/reviews").status, "fail");
});

test("empty PR render fails with a non-empty feed", () => {
  const fixture = baseline();
  fixture.rendered["prs/pull-requests"].rows = 0;
  assertFailure(evaluate(fixture), "prs/pull-requests", /renders empty/);
});

test("project checks count open, deduplicated feed and board PRs in their new sections", () => {
  const fixture = baseline();
  const link = (number) => `https://github.com/ROWSHR/rows-admin/pull/${number}`;
  fixture.sources.feed.prs = [
    { link: link(1), base: "PAYROLL" },
    { link: link(1) + "/", base: "PAYROLL" },
    { link: link(2), head: "feature/rows-5349" },
    { link: link(3), head: "documents/closed", state: "CLOSED" },
    { link: link(4), labels: [{ name: "Library" }], state: "MERGED" },
  ];
  fixture.sources.board.glance.waiting = [{ title: "ROWS-5349 board-only PR", link: link(5) }];
  fixture.rendered["prs/pull-requests"].rows = 0;
  let results = evaluate(fixture);
  assertFailure(results, "payroll/prs", /0 rendered of 1 source rows/);
  assertFailure(results, "documents/prs", /0 rendered of 2 source rows/);
  assert.equal(resultFor(results, "prs/pull-requests").status, "pass");

  fixture.rendered["payroll/prs"].rows = 1;
  fixture.rendered["documents/prs"].rows = 2;
  results = evaluate(fixture);
  assert.equal(formatResult(resultFor(results, "payroll/prs")), "PASS payroll/prs -- 1 rendered, 1 source rows");
  assert.equal(formatResult(resultFor(results, "documents/prs")), "PASS documents/prs -- 2 rendered, 2 source rows");
});

test("unhealthy GitHub feed fails with its error even when rows render", () => {
  const fixture = baseline();
  fixture.sources.feed.github = { ok: false, error: "rate limit exceeded" };
  assertFailure(evaluate(fixture), "prs/pull-requests", /^GitHub feed error: rate limit exceeded$/);
  fixture.sources.feed.github = { ok: true, error: "stale cache" };
  assertFailure(evaluate(fixture), "prs/pull-requests", /^GitHub feed error: stale cache$/);
  fixture.sources.feed.github = { ok: false };
  assertFailure(evaluate(fixture), "prs/pull-requests", /^GitHub feed error: feed.github.ok is not true$/);
});

test("empty Needs you and To-do renders fail with non-empty sources", () => {
  const fixture = baseline();
  for (const section of ["board/needs-you", "board/todos"]) fixture.rendered[section].rows = 0;
  const results = evaluate(fixture);
  assertFailure(results, "board/needs-you", /0 rendered of 1 source rows/);
  assertFailure(results, "board/todos", /0 rendered of 1 source rows/);
});

test("an absent required section fails when the source has rows", () => {
  const fixture = baseline();
  delete fixture.rendered["board/todos"];
  assertFailure(evaluate(fixture), "board/todos", /^section not rendered$/);
  fixture.sources.todos.items = [];
  assert.equal(formatResult(resultFor(evaluate(fixture), "board/todos")), "PASS board/todos -- empty source, empty render");
});

test("ticket count supports both an array and a number", () => {
  const fixture = baseline();
  fixture.rendered["prs/tickets"].rows = 0;
  assertFailure(evaluate(fixture), "prs/tickets", /0 rendered of 1 source rows/);
  fixture.sources.board.glance.tickets = 4;
  assertFailure(evaluate(fixture), "prs/tickets", /0 rendered of 4 source rows/);
});

test("an unset non-Linear settings key also fails", () => {
  const fixture = baseline();
  fixture.sources.settings.settings[1] = { key: "GITHUB_TOKEN", set: false, source: "missing" };
  assertFailure(evaluate(fixture), "settings/GITHUB_TOKEN", /^GITHUB_TOKEN is not set \(source: missing\)$/);
});

test("testable sections fail when the heading advertises rows and none render", () => {
  const fixture = baseline();
  for (const section of ["project/payroll-testable", "project/documents-testable"]) {
    fixture.rendered[section] = { rows: 0, headingCount: 2 };
    assertFailure(evaluate(fixture), section, /0 rendered of 2 source rows/);
  }
});

test("absent project panels or testable sections are skipped", () => {
  const fixture = baseline();
  delete fixture.rendered["project/payroll-testable"];
  delete fixture.rendered["project/documents-testable"];
  const results = evaluate(fixture);
  for (const section of ["project/payroll-testable", "project/documents-testable"]) {
    assert.equal(formatResult(resultFor(results, section)), `SKIP ${section} -- tab not present`);
  }
  assert.equal(exitCode(results), 0);
});

test("formatted errors and settings do not expose credential values", () => {
  const fixture = baseline();
  fixture.sources.settings.settings[0].value = "lin_api_SECRET123";
  fixture.sources.feed.linear.error = "request rejected for lin_api_SECRET123";
  fixture.sources.feed.github.error = "access denied: Authorization: Bearer confidential-header";
  const results = evaluate(fixture);
  assertFailure(results, "prs/hotfixes", /request rejected for \[redacted\]/);
  const output = results.map(formatResult).join("\n");
  assert.doesNotMatch(output, /SECRET123|confidential-header/);
});

test("run accepts an empty hotfix render only when HTTP state hides both tickets", async () => {
  const fixture = baseline();
  fixture.sources.feed.hotfix_tickets = [{ id: "ROWS-1" }, { id: "ROWS-2" }];
  fixture.rendered["prs/hotfixes"].rows = 0;
  const bodies = {
    "/__ab/feed": fixture.sources.feed,
    "/__ab/board": fixture.sources.board,
    "/__ab/todos": fixture.sources.todos,
    "/__ab/settings": fixture.sources.settings,
    "/__ab/hotfix/state": { done: ["ROWS-1"], dismissed: ["ROWS-2"] },
  };
  const lines = [];
  const options = {
    fetchImpl: async (url) => Object.hasOwn(bodies, url.pathname)
      ? Response.json(bodies[url.pathname])
      : new Response(null, { status: 404 }),
    readRendered: async () => fixture.rendered,
    log: (line) => lines.push(line),
  };

  assert.equal(await run(options), 0);
  assert.ok(lines.includes("PASS prs/hotfixes -- empty source, empty render"));

  delete bodies["/__ab/hotfix/state"];
  lines.length = 0;
  assert.equal(await run(options), 1);
  assert.ok(lines.includes("FAIL prs/hotfixes -- renders empty (0 rendered of 2 source rows)"));
});

test("run reads HTTP sources and returns 0, 1, or 2", async (t) => {
  const fixture = baseline();
  const bodies = {
    ...fixture.sources,
    "hotfix/state": { done: ["a"] },
  };
  let invalidEndpoint;
  function fixtureResponse(path) {
    const name = path.replace(/^\/__ab\//, "");
    if (!Object.hasOwn(bodies, name)) return new Response(null, { status: 404 });
    if (name === invalidEndpoint) return new Response("<html>");
    return Response.json(bodies[name]);
  }
  const server = createServer(async (req, res) => {
    const response = fixtureResponse(req.url);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  });
  t.after(() => { if (server.listening) server.close(); });
  let fetchImpl = fetch;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    // Some coding sandboxes forbid listen(). Exercise the same endpoint contract through fetch injection.
    if (error.code !== "EPERM" && error.code !== "EACCES") throw error;
    fetchImpl = async (url) => fixtureResponse(url.pathname);
  }

  const baseUrl = `http://127.0.0.1:${server.address()?.port ?? 1}`;
  const lines = [];
  const options = { baseUrl, fetchImpl, readRendered: async () => fixture.rendered, log: (line) => lines.push(line) };
  assert.deepEqual((await collectSources(baseUrl, fetchImpl)).hotfixState, { done: ["a"] });
  assert.equal(await run(options), 0);
  assert.equal(lines.pop(), "section-check: 12 passed, 0 failed");

  bodies.feed.linear = { enabled: false };
  invalidEndpoint = "hotfix/state";
  assert.deepEqual((await collectSources(baseUrl, fetchImpl)).hotfixState, {});
  delete bodies["hotfix/state"];
  assert.deepEqual((await collectSources(baseUrl, fetchImpl)).hotfixState, {});
  lines.length = 0;
  assert.equal(await run(options), 1);
  assert.match(lines.find((line) => line.startsWith("FAIL")), /^FAIL prs\/hotfixes -- .*LINEAR_API_KEY missing/);
  assert.equal(lines.pop(), "section-check: 11 passed, 1 failed");

  lines.length = 0;
  assert.equal(await run({ ...options, readRendered: async () => { throw new Error("sensitive browser error"); } }), 2);
  assert.match(lines[0], /could not read the board in Chrome/);
  assert.doesNotMatch(lines[0], /sensitive browser error/);

  invalidEndpoint = "board";
  lines.length = 0;
  assert.equal(await run(options), 2);
  assert.match(lines[0], /\/__ab\/board returned invalid JSON/);

  if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  lines.length = 0;
  assert.equal(await run({ ...options, fetchImpl: fetch }), 2);
  assert.match(lines[0], /\/__ab\/(feed|board|todos|settings) unreachable/);
});
