import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Board, Decision, Todo, Todos } from "../src/data/types";
import { needsYou } from "../src/visibility";
import { runCommand } from "./run-command";

// Runs the bin/ab.mjs commands from README.md exactly as written. HOME is a temp dir whose
// action-board/bin/ab.mjs links to the real one, and AB_FILE points at a temp board.ts next to it.
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const README = readFileSync(join(ROOT, "README.md"), "utf8");
const AB = "node ~/action-board/bin/ab.mjs";
const commands = [...README.matchAll(/```sh\n(node ~\/action-board\/bin\/ab\.mjs [^\n]+)\n```/g)].map((m) => m[1]);
const [raiseCmd, answerCmd, answerMultiCmd, answerCustomCmd, clearCmd, restoreCmd, priorityCmd, glanceCmd, hotCmd, unhotCmd, openCmd, checkCmd, lintCmd, backfillCmd, backfillTitlesCmd, payrollCmd, testableCmd,
  documentsCmd, documentsTestableCmd,
  todoAddCmd, todoUpdateCmd, todoCommentCmd, todoDoneCmd, todoReopenCmd, todoListCmd] = commands;

const home = mkdtempSync(join(tmpdir(), "ab-readme-"));
const gh = join(home, "gh");
const appDir = join(home, "action-board/app");
const file = join(appDir, "src/data/board.ts");
const cleared = join(appDir, ".ab-cleared.jsonl");
const abLog = join(appDir, ".ab-log.jsonl");
const payrollFile = join(appDir, "src/data/payroll.ts");
const testableFile = join(appDir, "src/data/payroll-testable.ts");
const todosFile = join(appDir, "src/data/todos.ts");
// The hot/unhot event log: a temp file, never the repo's data/events.jsonl.
const eventsFile = join(home, "data/events.jsonl");
mkdirSync(join(appDir, "src/data"), { recursive: true });
mkdirSync(join(home, "action-board/bin"));
symlinkSync(join(ROOT, "bin/ab.mjs"), join(home, "action-board/bin/ab.mjs"));
writeFileSync(gh, `#!/bin/sh
case "$1 $2" in
  "pr view") echo '{"state":"OPEN"}' ;;
  "pr list") echo '[]' ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
afterAll(() => rmSync(home, { recursive: true, force: true }));

const A = "/* BOARD-JSON-START */";
const Z = "/* BOARD-JSON-END */";
const original = readFileSync(join(ROOT, "app/src/data/board.ts"), "utf8");
const glance0 = JSON.parse(original.slice(original.indexOf(A) + A.length, original.indexOf(Z))).glance;

const merge: Decision = {
  id: "merge-1461",
  title: "Merge #1461 hired application guard",
  card_ref: "ROWS-4382",
  context: "PR #1461 adds the hired application guard. Avi approved the code and Cally wants to review it too.",
  question: "Merge the hired application guard now, or wait for Cally?",
  what_happens_after: "Six merges it and moves ROWS-4382 to Done.",
  options: [
    { id: "merge", label: "Merge now" },
    { id: "wait", label: "Wait for Cally" },
  ],
  created_at: "2026-11-10T08:00:00.000Z",
};
const notify: Decision = {
  id: "notify-1550",
  title: "Billing banner PR reviewers",
  card_ref: "rows-frontend#1550",
  context: "PR #1550 moves the billing banner to the top of the Payroll screen. It is ready and needs a reviewer.",
  question: "Who should I ask to look at the billing banner PR?",
  what_happens_after: "Six sends each person you pick a note with the PR.",
  options: [
    { id: "cally", label: "Cally" },
    { id: "avi", label: "Avi" },
    { id: "allen", label: "Allen" },
  ],
  multiSelect: true,
  created_at: "2026-11-10T08:00:00.000Z",
};

const DA = "/* TODOS-JSON-START */";
const DZ = "/* TODOS-JSON-END */";
const originalTodos = readFileSync(join(ROOT, "app/src/data/todos.ts"), "utf8");
const todosSeed = originalTodos.slice(0, originalTodos.indexOf(DA) + DA.length) + "\n" + JSON.stringify({ updated_at: "2026-11-26T15:00:00.000Z", items: [] }, null, 2) + "\n" + originalTodos.slice(originalTodos.indexOf(DZ));

// A fresh temp board.ts (the real file's text, with known decisions), an empty temp todos.ts, and no cleared ids or log.
const seed = (decisions: Decision[]) => {
  const b: Board = { updated_at: "2026-11-10T08:00:00.000Z", decisions, glance: glance0 };
  writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify(b, null, 2) + "\n" + original.slice(original.indexOf(Z)));
  writeFileSync(todosFile, todosSeed);
  rmSync(cleared, { force: true });
  rmSync(abLog, { force: true });
  rmSync(eventsFile, { force: true });
};
beforeEach(() => seed([]));

const run = (cmd: string, extra: NodeJS.ProcessEnv = {}) => {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, AB_GH: gh, AB_FILE: file, AB_EVENTS_FILE: eventsFile, AB_NO_SERVER: "1" };
  delete env.AB_URL;
  delete env.AB_MAX_HIGH;
  // An AB_PAYROLL_FILE or AB_TESTABLE_FILE left in the caller's shell would send payroll-refresh/testable outside the temp tree.
  delete env.AB_PAYROLL_FILE;
  delete env.AB_TESTABLE_FILE;
  delete env.AB_TODOS_FILE;
  delete env.AB_DOCUMENTS_FILE;
  delete env.AB_DOCUMENTS_TESTABLE_FILE;
  Object.assign(env, extra);
  const result = runCommand("bash", ["-c", cmd], { cwd: home, env });
  return { ...result, json: () => JSON.parse(result.out) };
};
const read = (): Board => {
  const s = readFileSync(file, "utf8");
  return JSON.parse(s.slice(s.indexOf(A) + A.length, s.indexOf(Z)));
};
const find = (id: string) => read().decisions.find((x) => x.id === id);
const raiseJson = JSON.parse(raiseCmd.slice(raiseCmd.indexOf("'") + 1, -1));
const raiseWith = (d: object) => `${AB} raise '${JSON.stringify(d)}'`;

// Runs a refused command and checks the exit code, the message, and that board.ts did not change.
const refused = (cmd: string, code: number, msg: RegExp) => {
  const before = readFileSync(file, "utf8");
  const r = run(cmd);
  expect([cmd, r.status]).toEqual([cmd, code]);
  expect(r.err).toMatch(msg);
  expect(readFileSync(file, "utf8")).toBe(before);
};

describe("README ab.mjs commands", () => {
  it("finds one command per subcommand, plus multi-select and free-text answers", () => {
    expect(commands.map((c) => c.split(" ")[2])).toEqual([
      "raise", "answer", "answer", "answer", "clear", "restore", "priority", "glance", "hot", "unhot", "open", "check", "lint", "backfill-stamps", "backfill-titles", "payroll-refresh", "payroll-testable",
      "documents-refresh", "documents-testable",
      "todo-add", "todo-update", "todo-comment", "todo-done", "todo-reopen", "todo-list",
    ]);
    expect(raiseCmd).not.toMatch(/'.*'.*'/);
    expect(answerMultiCmd).toBe(`${AB} answer notify-1550 cally,allen --by app --at 2026-11-10T09:05:00.000Z`);
    expect(answerCustomCmd).toBe(`${AB} answer merge-1461 --custom "Wait until Cally is back on Monday" --by chat`);
    expect(glanceCmd).toBe(`${AB} glance < glance.json`);
    expect(README).not.toMatch(/```sh\nnode -e/);
  });

  it("raise: writes the decision, keeps the file's wrapper, prints the chat card", () => {
    const r = run(raiseCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toMatchObject({
      ok: true,
      board: "live",
      card: {
        title: "Merge #1461 hired application guard",
        context: raiseJson.context,
        question: merge.question,
        options: ["Merge now", "Wait for Cally"],
        multiSelect: false,
        allowCustom: true,
        link: raiseJson.link,
        decision_id: "merge-1461",
        priority: "high",
        blocking: true,
        blocks: "PR #1461 hired application guard merge",
        footer: expect.stringContaining("(merge-1461)"),
      },
    });
    expect(Object.keys(r.json().card).slice(0, 3)).toEqual(["title", "context", "question"]);
    const d = find("merge-1461")!;
    expect(d).toMatchObject({ context: raiseJson.context, card_ref: raiseJson.card_ref, link: raiseJson.link, what_happens_after: merge.what_happens_after, options: merge.options });
    expect(d.title).toBe("Merge #1461 hired application guard");
    // The README card blocks a merge, so it is stored high.
    expect(d).toMatchObject({ blocking: true, priority: "high", blocks: "PR #1461 hired application guard merge" });
    expect(Object.keys(d).slice(0, 2)).toEqual(["id", "title"]);
    expect(d.answer).toBeUndefined();
    expect(Date.parse(d.created_at)).not.toBeNaN();
    expect(d.updated_at).toBe(d.created_at);
    expect(needsYou(read().decisions, {}).map((x) => x.id)).toEqual(["merge-1461"]);
    const s = readFileSync(file, "utf8");
    expect(s.startsWith('// @ts-nocheck\nimport type { Board } from "./types";')).toBe(true);
    expect(s.trimEnd().endsWith(`${Z}\n;`)).toBe(true);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"raise","id":"merge-1461"/);

    // Raising an open id again replaces it and keeps created_at.
    expect(run(raiseWith({ ...raiseJson, title: "Hired application guard merge timing", question: "Merge the hired application guard today?" })).status).toBe(0);
    expect(find("merge-1461")).toMatchObject({ title: "Hired application guard merge timing", question: "Merge the hired application guard today?", created_at: d.created_at });
    expect(Date.parse(find("merge-1461")!.updated_at!)).toBeGreaterThan(Date.parse(d.created_at));
    expect(read().decisions).toHaveLength(1);
  });

  it("raise: link is stored and stands in for a missing card_ref, and the JSON can come from stdin", () => {
    const { card_ref: _, ...rest } = raiseJson;
    writeFileSync(join(home, "d.json"), JSON.stringify({ ...rest, id: "from-stdin", multiSelect: true }));
    const r = run(`${AB} raise < d.json`);
    expect(r.status).toBe(0);
    expect(r.json().card).toMatchObject({ link: raiseJson.link, multiSelect: true });
    expect(find("from-stdin")).toMatchObject({ card_ref: raiseJson.link, link: raiseJson.link, multiSelect: true });
  });

  it("raise: refuses bad input with exit 2", () => {
    const { title: _, ...noTitle } = raiseJson;
    const opts = raiseJson.options;
    const bad: [object, RegExp][] = [
      [noTitle, /title is required/],
      [{ ...raiseJson, title: "  " }, /title is required/],
      [{ ...raiseJson, answer: { answer: "merge" } }, /unknown field answer/],
      [{ ...raiseJson, updated_at: "2026-11-10T09:00:00.000Z" }, /unknown field updated_at/],
      [{ ...raiseJson, id: "Merge_1461" }, /id must be lowercase-kebab/],
      [{ ...raiseJson, id: "ab" }, /id must be lowercase-kebab/],
      [{ ...raiseJson, question: "" }, /need question and what_happens_after/],
      [{ ...raiseJson, options: [] }, /need at least one option/],
      [{ ...raiseJson, options: [opts[0], opts[0]] }, /options need unique id\+label/],
      [{ ...raiseJson, options: [{ id: "custom", label: "Other" }] }, /'custom' is reserved/],
      [{ ...raiseJson, options: [{ id: "x" }] }, /options need unique id\+label/],
      [{ ...raiseJson, multiSelect: "yes" }, /multiSelect must be true or false/],
      [{ ...raiseJson, allowCustom: 0 }, /allowCustom must be true or false/],
      [{ ...raiseJson, context: undefined }, /^ab: context is required/],
      [{ ...raiseJson, context: "ROWS-4382 #1461" }, /^ab: context needs at least 6 plain words/],
      [{ ...raiseJson, question: "Should the PR be merged now?" }, /^ab: question: "the PR" is vague\. Name the thing in plain words/],
      [{ ...raiseJson, question: "Merge it now?" }, /^ab: question: "it" is vague/],
      [{ ...raiseJson, title: "Merge #1461?" }, /^ab: title: "Merge #1461\?" is only an id\. Add plain words/],
      [{ ...raiseJson, title: "a".repeat(61) }, /^ab: title is 61 chars; keep it to 60 or fewer/],
      [{ ...raiseJson, title: "Hired application\nguard merge" }, /^ab: title must be one line/],
      [{ ...raiseJson, title: 1461 }, /^ab: title is required/],
      [{ ...raiseJson, blocking: undefined }, /^ab: blocking is required: true only if a named open PR, merge or task cannot move until this is answered, and then blocks names it; else false$/m],
      [{ ...raiseJson, blocking: "yes" }, /^ab: blocking is required/],
      [{ ...raiseJson, priority: "medium" }, /^ab: blocking cards are always high priority/],
      [{ ...raiseJson, priority: "low" }, /^ab: blocking cards are always high priority/],
      [{ ...raiseJson, blocks: undefined }, /^ab: blocking:true needs "blocks" \(1 to 200 chars\) naming the work it blocks: a card is blocking only when a named piece of in-flight work \(a specific open PR, merge or task being actively driven\) cannot move until Ethan answers$/m],
      [{ ...raiseJson, blocks: "" }, /^ab: blocking:true needs "blocks"/],
      [{ ...raiseJson, blocks: "   " }, /^ab: blocking:true needs "blocks"/],
      [{ ...raiseJson, blocks: "x".repeat(201) }, /^ab: blocking:true needs "blocks" \(1 to 200 chars\)/],
      [{ ...raiseJson, blocking: false }, /^ab: blocks is only for blocking:true cards: a card is blocking only when/],
    ];
    for (const [d, msg] of bad) refused(raiseWith(d), 2, msg);
    expect(read().decisions).toEqual([]);
  });

  it("raise: blocks is stored trimmed and listed in open; a re-raise with blocking:false drops it", () => {
    expect(run(raiseWith({ ...raiseJson, blocks: "  PR #1461 merge  " })).json().card.blocks).toBe("PR #1461 merge");
    expect(find("merge-1461")!.blocks).toBe("PR #1461 merge");
    expect(run(openCmd).json().open_priority).toEqual([{ id: "merge-1461", priority: "high", blocking: true, blocks: "PR #1461 merge" }]);
    const { blocks: _, ...free } = raiseJson;
    const r = run(raiseWith({ ...free, blocking: false }));
    expect(r.json().card).toMatchObject({ blocking: false, blocks: null });
    expect(find("merge-1461")).not.toHaveProperty("blocks");
    expect(find("merge-1461")!.blocking).toBe(false);
    expect(run(openCmd).json().open_priority).toEqual([{ id: "merge-1461", priority: "high", blocking: false, blocks: null }]);
  });

  it("check and lint: flag an open blocking card without blocks; check flags more than AB_MAX_HIGH open high cards", () => {
    const answered = { ...merge, id: "answered-1", blocking: true, priority: "high", answer: { answer: "merge", answer_label: "Merge now", answered_by: "chat", answered_at: "2026-11-10T09:05:00.000Z" } } as Decision;
    seed([{ ...merge, blocking: true, priority: "high" }, { ...notify, blocking: true, priority: "high", blocks: " " }, answered]);
    const check = run(checkCmd);
    expect(check.status).toBe(1);
    expect(check.json().problems).toEqual([
      "blocking is true but blocks is empty: name the in-flight work it holds up, or raise merge-1461 again with blocking:false",
      "blocking is true but blocks is empty: name the in-flight work it holds up, or raise notify-1550 again with blocking:false",
    ]);
    const lint = run(lintCmd);
    expect(lint.status).toBe(1);
    expect(lint.json().failing).toEqual([
      { id: "merge-1461", problems: [expect.stringMatching(/^blocking is true but blocks is empty/)] },
      { id: "notify-1550", problems: [expect.stringMatching(/^blocking is true but blocks is empty/)] },
    ]);

    const highs = (n: number) => [...Array(n)].map((_, i) => ({ ...merge, id: `high-${i + 1}`, priority: "high" }) as Decision);
    seed([...highs(10), { ...notify, priority: "low" }, answered]);
    expect(run(`${AB} check`).status).toBe(0);
    seed([...highs(11), answered]);
    const flood = run(`${AB} check`);
    expect(flood.status).toBe(1);
    expect(flood.json().problems).toEqual(["11 open cards are high (limit 10): a flood of high cards hides the real blockers"]);
    expect(run(lintCmd).status).toBe(0);
    expect(run(`${AB} check`, { AB_MAX_HIGH: "20" }).status).toBe(0);
    refused(`AB_MAX_HIGH=0 ${AB} check`, 2, /^ab: AB_MAX_HIGH must be a positive integer$/m);
  });

  it("answer: one option, as written; a retry is a no-op and an answered decision cannot be raised again", () => {
    seed([merge]);
    const r = run(answerCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toMatchObject({ ok: true, status: "answered", live: true });
    const answer = find("merge-1461")!.answer;
    expect(answer).toStrictEqual({ answer: "merge", answer_label: "Merge now", answered_by: "chat", answered_at: expect.any(String) });
    expect(Date.parse(answer!.answered_at)).not.toBeNaN();
    expect(find("merge-1461")).toMatchObject({ created_at: merge.created_at, updated_at: expect.any(String) });
    expect(Date.parse(find("merge-1461")!.updated_at!)).toBeGreaterThan(Date.parse(merge.created_at));
    expect(needsYou(read().decisions, {})).toEqual([]);

    const again = run(`${AB} answer merge-1461 wait --by app`);
    expect(again.status).toBe(0);
    expect(again.json()).toMatchObject({ status: "already-answered", answer: { answer: "merge" } });
    expect(find("merge-1461")!.answer).toStrictEqual(answer);
    refused(raiseCmd, 4, /merge-1461 is already answered/);
  });

  it("answer: several options on a multi-select decision, as written, stored in option order", () => {
    seed([notify, { ...notify, id: "notify-2" }, { ...notify, id: "notify-3" }]);
    expect(run(answerMultiCmd).status).toBe(0);
    expect(find("notify-1550")!.answer).toStrictEqual({
      answer: ["cally", "allen"],
      answer_label: ["Cally", "Allen"],
      answered_by: "app",
      answered_at: "2026-11-10T09:05:00.000Z",
    });
    expect(run(`${AB} answer notify-2 allen,cally --by chat`).status).toBe(0);
    expect(find("notify-2")!.answer).toMatchObject({ answer: ["cally", "allen"], answer_label: ["Cally", "Allen"] });
    expect(run(`${AB} answer notify-3 avi --by chat`).status).toBe(0);
    expect(find("notify-3")!.answer).toMatchObject({ answer: ["avi"], answer_label: ["Avi"] });
  });

  it("answer: free text, as written, and trimmed", () => {
    seed([merge, { ...merge, id: "custom-2", allowCustom: false }]);
    expect(run(answerCustomCmd).status).toBe(0);
    expect(find("merge-1461")!.answer).toStrictEqual({
      answer: "custom",
      answer_label: "Wait until Cally is back on Monday",
      answered_by: "chat",
      answered_at: expect.any(String),
      custom_text: "Wait until Cally is back on Monday",
    });
    expect(run(`${AB} answer custom-2 --custom "  Ask Paul instead  " --by app --at 2026-11-10T11:00:00.000Z`).status).toBe(0);
    expect(find("custom-2")!.answer).toStrictEqual({
      answer: "custom",
      answer_label: "Ask Paul instead",
      answered_by: "app",
      answered_at: "2026-11-10T11:00:00.000Z",
      custom_text: "Ask Paul instead",
    });
  });

  it("answer: refuses bad input with exit 2 and an unknown decision with exit 5", () => {
    seed([merge, notify]);
    refused(`${AB} answer merge-1461 merge,wait --by chat`, 2, /merge-1461 is single-select/);
    refused(`${AB} answer merge-1461 nope --by chat`, 2, /unknown option nope/);
    refused(`${AB} answer notify-1550 cally,nope --by chat`, 2, /unknown option nope/);
    refused(`${AB} answer merge-1461 , --by chat`, 2, /need an option id/);
    refused(`${AB} answer merge-1461 --by chat`, 2, /need an option id/);
    refused(`${AB} answer merge-1461 merge`, 2, /usage: ab answer/);
    refused(`${AB} answer merge-1461 merge --by someone`, 2, /usage: ab answer/);
    refused(`${AB} answer merge-1461 --custom "   " --by chat`, 2, /blank custom text/);
    refused(`${AB} answer missing merge --by chat`, 5, /no decision missing/);
    expect(needsYou(read().decisions, {}).map((x) => x.id)).toEqual(["merge-1461", "notify-1550"]);
  });

  it("clear: removes the decision as written and refuses to raise its id again", () => {
    seed([merge]);
    const r = run(clearCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({ ok: true, status: "cleared", id: "merge-1461" });
    expect(find("merge-1461")).toBeUndefined();
    const tomb = JSON.parse(readFileSync(cleared, "utf8").trim());
    expect(Object.keys(tomb)).toEqual(["id", "reason", "at", "card"]);
    expect(tomb).toMatchObject({ id: "merge-1461", reason: "Cally merged it" });
    expect(tomb.card).toStrictEqual(merge);
    refused(clearCmd, 5, /no decision merge-1461/);
    refused(raiseCmd, 4, /merge-1461 was cleared before/);
    seed([merge]);
    refused(`${AB} clear merge-1461`, 2, /usage: ab clear/);
    expect(existsSync(cleared)).toBe(false);
  });

  it("restore: brings the cleared card back as written; raise works on the id again; refusals leave the board alone", () => {
    seed([{ ...merge, priority: "high", updated_at: "2026-11-10T08:30:00.000Z" }, notify]);
    const before = read().decisions;
    expect(run(clearCmd).status).toBe(0);
    const r = run(restoreCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({ ok: true, status: "restored", id: "merge-1461" });
    // Back at the end, identical to what was cleared.
    expect(read().decisions).toStrictEqual([before[1], before[0]]);
    const lines = readFileSync(cleared, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => Object.keys(l))).toEqual([["id", "reason", "at", "card"], ["id", "restored", "at"]]);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"restore","id":"merge-1461"\}/);
    refused(restoreCmd, 4, /merge-1461 is already on the board/);
    refused(`${AB} restore notify-9999`, 5, /nothing to restore for notify-9999/);
    refused(`${AB} restore`, 2, /usage: ab restore/);
    expect(run(raiseCmd).status).toBe(0);
    // A tombstone from before cards were kept cannot be restored, and raise still refuses that id.
    seed([]);
    writeFileSync(cleared, JSON.stringify({ id: "merge-1461", reason: "old", at: "2026-11-01T00:00:00.000Z" }) + "\n");
    refused(restoreCmd, 4, /merge-1461 was cleared without a saved card; it cannot be restored/);
    refused(raiseCmd, 4, /merge-1461 was cleared before/);
  });

  it("priority: sets only that card's priority as written; check counts it; refusals leave the board alone", () => {
    seed([merge, notify]);
    const before = read();
    const r = run(priorityCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({ ok: true, id: "merge-1461", priority: "high", was: "medium", live: true });
    const after = read();
    expect(after.decisions).toStrictEqual([{ ...merge, priority: "high" }, notify]);
    expect(after.glance).toStrictEqual(before.glance);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"priority","id":"merge-1461","priority":"high"\}/);
    expect(run(`${AB} check`).json()).toMatchObject({
      priority_open: { high: 1, medium: 1, low: 0 },
      open_priority: [
        { id: "merge-1461", priority: "high", blocking: null, blocks: null },
        { id: "notify-1550", priority: "medium", blocking: null, blocks: null },
      ],
    });
    // raise's priority shows on the printed card; a re-raise without it keeps the stored one.
    expect(run(raiseCmd).json().card.priority).toBe("high");
    expect(find("merge-1461")!.priority).toBe("high");
    refused(raiseWith({ ...raiseJson, priority: "urgent" }), 2, /priority must be high, medium or low/);
    // The README card blocks a merge: once re-raised it stays high.
    refused(`${AB} priority merge-1461 low`, 2, /merge-1461 is a blocking card; blocking cards stay high/);
    refused(`${AB} priority merge-1461 urgent`, 2, /usage: ab priority <id> <high\|medium\|low>/);
    refused(`${AB} priority merge-1461`, 2, /usage: ab priority/);
    refused(`${AB} priority nope-1 low`, 5, /no decision nope-1 on the board/);
    expect(run(`${AB} answer merge-1461 merge --by chat`).status).toBe(0);
    refused(`${AB} priority merge-1461 low`, 4, /merge-1461 is already answered/);
  });

  it("glance: replaces the glance from stdin, as written", () => {
    const glance = { waiting: [{ title: "W", who: "Someone" }], tickets: [{ id: "ROWS-1", title: "T", status: "To Do" }] };
    writeFileSync(join(home, "glance.json"), JSON.stringify(glance));
    const r = run(glanceCmd);
    expect(r.status).toBe(0);
    // A missing others list is written as [].
    expect(r.json()).toEqual({ ok: true, live: true, counts: { waiting: 1, tickets: 1, others: 0 } });
    expect(read().glance).toStrictEqual({ ...glance, others: [] });

    // A legacy empty parked list is accepted and dropped from the file.
    writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, parked: [] }));
    expect(run(glanceCmd).json()).toEqual({ ok: true, live: true, counts: { waiting: 1, tickets: 1, others: 0 } });
    expect(read().glance).toStrictEqual({ ...glance, others: [] });

    const others = [{ title: "Tax tiers", author: "Allen", who: "Your review requested", link: "https://github.com/o/r/pull/1" }];
    writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, others }));
    expect(run(glanceCmd).json()).toEqual({ ok: true, live: true, counts: { waiting: 1, tickets: 1, others: 1 } });
    expect(read().glance).toStrictEqual({ ...glance, others });

    writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, waiting: {} }));
    refused(glanceCmd, 2, /glance.waiting must be an array/);
  });

  it("glance: refuses a bad others list or item, board unchanged", () => {
    const glance = { waiting: [], tickets: [] };
    const ok = { title: "T", author: "A", who: "W", link: "https://x.y/1" };
    const cases: [unknown, RegExp][] = [
      [{}, /glance\.others must be an array/],
      [[{ ...ok, author: undefined }], /glance\.others\[0\]\.author must be a non-blank string/],
      [[ok, { ...ok, who: " " }], /glance\.others\[1\]\.who must be a non-blank string/],
      [[{ ...ok, status: "Open" }], /glance\.others\[0\] has unknown key status/],
      [[{ ...ok, link: "github.com/o/r/pull/1" }], /glance\.others\[0\]\.link must start with http:\/\/ or https:\/\//],
      [["PR"], /glance\.others\[0\] must be an object/],
    ];
    for (const [others, msg] of cases) {
      writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, others }));
      refused(glanceCmd, 2, msg);
    }
  });

  it("glance: refuses a non-empty parked list; those are decisions now", () => {
    const glance = { waiting: [], tickets: [] };
    writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, parked: [{ title: "Whether to reply to Paul" }] }));
    refused(glanceCmd, 2, /glance\.parked is retired: raise those as decisions with "ab raise" instead/);
    writeFileSync(join(home, "glance.json"), JSON.stringify({ ...glance, parked: {} }));
    refused(glanceCmd, 2, /glance\.parked must be an array/);
  });

  it("glance: accepts base, head and hot on PR items, keeps hot markers across a refresh, an explicit hot wins", () => {
    const pr = { title: "Analytics for Judy", who: "Allen's re-review", link: "https://github.com/ROWSHR/rows-backend/pull/1764", base: "payroll", head: "ROWS-1-analytics" };
    const other = { title: "Tax tiers", author: "Allen", who: "Your review requested", link: "https://github.com/o/r/pull/1", base: "main", head: "hotfix/tax", hot: true };
    const glance = (g: object) => writeFileSync(join(home, "glance.json"), JSON.stringify({ tickets: [], ...g }));
    glance({ waiting: [pr], others: [other] });
    expect(run(glanceCmd).json()).toEqual({ ok: true, live: true, counts: { waiting: 1, tickets: 0, others: 1 } });
    expect(read().glance).toStrictEqual({ waiting: [pr], tickets: [], others: [other] });

    // A routine refresh without hot keys keeps the marker on the same link, and only there.
    const { hot: _, ...plain } = other;
    glance({ waiting: [pr], others: [plain, { ...plain, link: "https://github.com/o/r/pull/2" }] });
    expect(run(glanceCmd).status).toBe(0);
    expect(read().glance.others).toStrictEqual([other, { ...plain, link: "https://github.com/o/r/pull/2" }]);
    expect(read().glance.waiting).toStrictEqual([pr]);
    // The marker follows the link across lists too.
    glance({ waiting: [{ ...pr, link: other.link }], others: [] });
    expect(run(glanceCmd).status).toBe(0);
    expect(read().glance.waiting).toStrictEqual([{ ...pr, link: other.link, hot: true }]);
    // An explicit hot:false wins.
    glance({ waiting: [{ ...pr, link: other.link, hot: false }], others: [] });
    expect(run(glanceCmd).status).toBe(0);
    expect(read().glance.waiting).toStrictEqual([{ ...pr, link: other.link, hot: false }]);

    const cases: [object, RegExp][] = [
      [{ waiting: [{ ...pr, base: " " }], others: [] }, /glance\.waiting\[0\]\.base must be a non-blank string \(a branch name\)/],
      [{ waiting: [], others: [{ ...other, head: 3 }] }, /glance\.others\[0\]\.head must be a non-blank string/],
      [{ waiting: [], others: [{ ...other, hot: "yes" }] }, /glance\.others\[0\]\.hot must be true or false/],
      [{ waiting: [pr, { ...pr, hot: 1 }], others: [] }, /glance\.waiting\[1\]\.hot must be true or false/],
    ];
    for (const [g, msg] of cases) {
      glance(g);
      refused(glanceCmd, 2, msg);
    }
  });

  it("hot and unhot: as written, record the mark in the hot map and on the glance PRs with that link, log real changes", () => {
    const link = "https://github.com/ROWSHR/rows-backend/pull/1764";
    const mine = { title: "Analytics for Judy", who: "Allen's re-review", link };
    const theirs = { title: "Tax tiers", author: "Allen", who: "Your review requested", link, base: "payroll" };
    const lone = { ...theirs, link: "https://github.com/ROWSHR/rows-frontend/pull/7" };
    const b = read();
    writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify({ ...b, glance: { waiting: [mine], tickets: [], others: [theirs, lone] } }, null, 2) + "\n" + original.slice(original.indexOf(Z)));
    const events = () => (existsSync(eventsFile) ? readFileSync(eventsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

    expect(hotCmd).toBe(`${AB} hot ${link}`);
    const r = run(hotCmd);
    expect(r.status).toBe(0);
    const mark = { hot: true, by: "cli", at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) };
    const stamp = { hot_by: "cli", hot_at: r.json().mark.at };
    expect(r.json()).toEqual({ ok: true, live: true, section: "waiting", item: { ...mine, hot: true, ...stamp }, mark, status: "changed" });
    expect(read().hot).toEqual({ [link]: mark });
    // Every glance PR with that link gets it; the reply names the first (waiting first).
    expect(read().glance).toStrictEqual({ waiting: [{ ...mine, hot: true, ...stamp }], tickets: [], others: [{ ...theirs, hot: true, ...stamp }, lone] });
    expect(read().updated_at).not.toBe(b.updated_at);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"hot","link":"https:\/\/github\.com\/ROWSHR\/rows-backend\/pull\/1764","section":"waiting","live":true\}/);
    expect(events()).toEqual([{ at: stamp.hot_at, kind: "hot", url: link, by: "cli" }]);
    // Again: already hot, nothing written or logged.
    const before = readFileSync(file, "utf8");
    expect(run(hotCmd).json()).toMatchObject({ ok: true, status: "unchanged", mark: { hot: true, by: "cli", at: stamp.hot_at } });
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(events()).toHaveLength(1);

    expect(run(`${AB} hot ${lone.link} --by six`).json()).toMatchObject({ section: "others", item: { ...lone, hot: true, hot_by: "six" }, status: "changed" });

    expect(unhotCmd).toBe(`${AB} unhot ${link}`);
    const u = run(unhotCmd).json();
    expect(u).toEqual({ ok: true, live: true, section: "waiting", item: { ...mine, hot_by: "cli", hot_at: u.mark.at }, mark: { ...mark, hot: false }, status: "changed" });
    expect(read().glance.waiting).toStrictEqual([{ ...mine, hot_by: "cli", hot_at: u.mark.at }]);
    expect(read().hot?.[link]).toEqual({ hot: false, by: "cli", at: u.mark.at });
    expect(run(unhotCmd).json()).toMatchObject({ status: "unchanged" });
    expect(events().map((e) => [e.kind, e.url, e.by])).toEqual([["hot", link, "cli"], ["hot", lone.link, "six"], ["unhot", link, "cli"]]);

    // A PR in no glance list: only the hot map entry (the PRs tab flame on a feed row with no board card).
    const glanceBefore = read().glance;
    const feedOnly = "https://github.com/ROWSHR/rows-backend/pull/404";
    expect(run(`${AB} hot ${feedOnly}/`).json()).toEqual({ ok: true, live: true, section: null, item: null, mark, status: "changed" });
    expect(read().hot?.[feedOnly]).toMatchObject({ hot: true, by: "cli" });
    expect(read().glance).toStrictEqual(glanceBefore);

    refused(`${AB} hot https://github.com/o/r/pull/404`, 2, /^ab: hot: url must be a GitHub PR URL of the form https:\/\/github\.com\/ROWSHR\/<repo>\/pull\/<number>, got https:\/\/github\.com\/o\/r\/pull\/404 \(the org must be ROWSHR, not o\)/);
    refused(`${AB} unhot ${link}/files`, 2, /nothing may follow the PR number/);
    refused(`${AB} hot ${link} --by "six bot"`, 2, /^ab: hot: --by must be 1 to 32 letters, digits, _ or -/);
    refused(`${AB} hot`, 2, /^ab: usage: ab hot <pr-url> \[--by name\]/);
    refused(`${AB} hot pull/1764`, 2, /usage: ab hot <pr-url>/);
    refused(`${AB} unhot ${link} ${lone.link}`, 2, /usage: ab unhot <pr-url>/);
    expect(events()).toHaveLength(4);
  });

  it("open and check: as written, and check exits 1 when chat and board disagree", () => {
    seed([merge, notify]);
    const open = run(openCmd);
    expect(open.status).toBe(0);
    expect(open.json()).toEqual({
      ok: true,
      open_on_board: ["merge-1461", "notify-1550"],
      served_open: null,
      counts: { waiting: glance0.waiting.length, tickets: glance0.tickets.length, others: glance0.others?.length ?? 0 },
      priority_open: { high: 0, medium: 2, low: 0 },
      open_priority: [
        { id: "merge-1461", priority: "medium", blocking: null, blocks: null },
        { id: "notify-1550", priority: "medium", blocking: null, blocks: null },
      ],
      problems: [],
    });

    const check = run(checkCmd);
    expect(check.status).toBe(0);
    expect(check.json()).toMatchObject({ ok: true, problems: [] });

    const boardOnly = run(`${AB} check --chat merge-1461`);
    expect(boardOnly.status).toBe(1);
    expect(boardOnly.json().problems).toEqual([expect.stringContaining("board decision notify-1550 has no open chat card")]);
    expect(run(`${AB} open --chat merge-1461`).status).toBe(0);

    const chatOnly = run(`${AB} check --chat merge-1461,notify-1550,ghost-1`);
    expect(chatOnly.status).toBe(1);
    expect(chatOnly.json().problems).toEqual([expect.stringContaining("chat card ghost-1 is NOT on the board")]);

    expect(run(answerCmd).status).toBe(0);
    const answered = run(checkCmd);
    expect(answered.status).toBe(1);
    expect(answered.json().problems).toEqual([expect.stringContaining("chat card merge-1461 is answered on the board")]);
  });

  it("open, check and raise neither need a parked key nor touch a legacy empty one", () => {
    const legacy = { waiting: [], parked: [], tickets: [] };
    const b: Board = { updated_at: "2026-11-10T08:00:00.000Z", decisions: [merge, notify], glance: legacy };
    writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify(b, null, 2) + "\n" + original.slice(original.indexOf(Z)));
    expect(run(checkCmd).status).toBe(0);
    expect(run(raiseWith({
      ...raiseJson,
      id: "legacy-1",
      title: "Legacy parked board check",
      question: "Ship the legacy parked board check today?",
    })).status).toBe(0);
    expect(read().glance).toStrictEqual(legacy);

    const { parked: _, ...noParked } = legacy;
    writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify({ ...b, glance: noParked }, null, 2) + "\n" + original.slice(original.indexOf(Z)));
    expect(run(openCmd).status).toBe(0);
    expect(run(checkCmd).status).toBe(0);
    expect(read().glance).toStrictEqual(noParked);
  });

  it("check: reports glance counts, others 0 when the file has no others", () => {
    const b: Board = { updated_at: "2026-11-10T08:00:00.000Z", decisions: [merge], glance: { waiting: [], tickets: [] } };
    writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify(b, null, 2) + "\n" + original.slice(original.indexOf(Z)));
    const check = run(`${AB} check --chat merge-1461`);
    expect(check.status).toBe(0);
    expect(check.json().counts).toEqual({ waiting: 0, tickets: 0, others: 0 });

    const others = [{ title: "Tax tiers", author: "Allen", who: "Allen's fixes", link: "https://github.com/o/r/pull/1" }];
    writeFileSync(file, original.slice(0, original.indexOf(A) + A.length) + "\n" + JSON.stringify({ ...b, glance: { ...b.glance, others } }, null, 2) + "\n" + original.slice(original.indexOf(Z)));
    expect(run(`${AB} check --chat merge-1461`).json().counts).toEqual({ waiting: 0, tickets: 0, others: 1 });
  });

  it("lint: as written, flags open cards without context or with a vague question", () => {
    seed([merge, notify]);
    expect(run(lintCmd).status).toBe(0);
    expect(run(lintCmd).json()).toEqual({ ok: true, failing: [], stale: [], unknown: [] });

    const { context: _, ...noContext } = notify;
    const answered = { ...merge, id: "answered-1", question: "Ship it?", answer: { answer: "merge", answer_label: "Merge now", answered_by: "chat", answered_at: "2026-11-10T09:05:00.000Z" } } as Decision;
    seed([merge, noContext, { ...merge, id: "vague-1", question: "What should happen to the ticket?" }, answered]);
    const before = readFileSync(file, "utf8");
    const r = run(lintCmd);
    expect(r.status).toBe(1);
    expect(r.json()).toEqual({
      ok: false,
      failing: [
        { id: "notify-1550", problems: [expect.stringMatching(/^context is required/)] },
        { id: "vague-1", problems: [expect.stringMatching(/^question: "the ticket" is vague/)] },
      ],
      stale: [],
      unknown: [],
    });
    expect(readFileSync(file, "utf8")).toBe(before);

    const { title: _t, ...noTitle } = merge;
    seed([noTitle as Decision]);
    const t = run(lintCmd);
    expect(t.status).toBe(1);
    expect(t.json().failing).toEqual([{ id: "merge-1461", problems: [expect.stringMatching(/^title is required/)] }]);
  });

  it("backfill-titles: as written, titles open cards without one; an invalid title writes nothing", () => {
    const { title: _m, ...mergeNoTitle } = merge;
    const { title: _n, ...notifyNoTitle } = notify;
    const answered = { ...mergeNoTitle, id: "answered-1", answer: { answer: "merge", answer_label: "Merge now", answered_by: "chat", answered_at: "2026-11-10T09:05:00.000Z" } };
    const stamped = { ...mergeNoTitle, updated_at: "2026-11-10T08:30:00.000Z" };
    seed([stamped, notifyNoTitle, answered, { ...merge, id: "has-title" }] as Decision[]);
    const titles = (m: object) => writeFileSync(join(home, "titles.json"), JSON.stringify(m));

    titles({ "merge-1461": "Hired application guard merge", "notify-1550": "ROWS-1" });
    refused(backfillTitlesCmd, 2, /^ab: notify-1550: title: "ROWS-1" is only an id/);

    titles({ "merge-1461": " Hired application guard merge ", "answered-1": "Answered card title", "has-title": "Other title words", "gone-1": "Unknown card title" });
    const r = run(backfillTitlesCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({
      ok: true,
      wrote: true,
      set: ["merge-1461"],
      unknown: ["gone-1"],
      skipped_answered: ["answered-1"],
      skipped_has_title: ["has-title"],
      still_missing: ["notify-1550"],
    });
    const d = find("merge-1461")!;
    expect(d).toStrictEqual({ ...stamped, title: "Hired application guard merge" });
    expect(Object.keys(d).slice(0, 2)).toEqual(["id", "title"]);
    expect(find("has-title")!.title).toBe(merge.title);
    expect(find("answered-1")).not.toHaveProperty("title");
    expect(readFileSync(abLog, "utf8").trim().split("\n").at(-1)).toMatch(/"op":"backfill-titles","count":1\}$/);
  });

  it("backfill-stamps: as written, fills missing stamps from the log; --dry-run and a second run write nothing", () => {
    const { created_at: _, ...noCreated } = notify;
    seed([merge, noCreated as Decision]);
    const log = [
      { at: "2026-11-10T08:00:00.300Z", op: "raise", id: "merge-1461" },
      { at: "2026-11-10T08:30:00.300Z", op: "raise", id: "notify-1550" },
      { at: "2026-11-10T09:05:00.000Z", op: "answer", id: "notify-1550" },
    ];
    writeFileSync(abLog, log.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const before = readFileSync(file, "utf8");
    const dry = run(`${backfillCmd} --dry-run`);
    expect(dry.status).toBe(0);
    expect(dry.json()).toMatchObject({ ok: true, dry_run: true, wrote: false, stamped: ["merge-1461", "notify-1550"] });
    expect(readFileSync(file, "utf8")).toBe(before);

    const r = run(backfillCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({
      ok: true,
      dry_run: false,
      wrote: true,
      stamped: ["merge-1461", "notify-1550"],
      blank: [],
      no_history: [],
      unchanged: 0,
      counts: { stamped: 2, blank: 0, no_history: 0, unchanged: 0, total: 2 },
    });
    expect(find("merge-1461")).toStrictEqual({ ...merge, updated_at: merge.created_at });
    expect(find("notify-1550")).toStrictEqual({ ...noCreated, created_at: "2026-11-10T08:30:00.300Z", updated_at: "2026-11-10T09:05:00.000Z" });
    expect(readFileSync(abLog, "utf8").trim().split("\n").at(-1)).toMatch(/"op":"backfill-stamps","count":2\}$/);

    const after = readFileSync(file, "utf8");
    expect(run(backfillCmd).json()).toMatchObject({ wrote: false, stamped: [], unchanged: 2 });
    expect(readFileSync(file, "utf8")).toBe(after);
  });

  it("payroll-refresh: rewrites the temp payroll.ts with the seed counts, byte for byte", () => {
    const PA = "/* PAYROLL-JSON-START */";
    const PZ = "/* PAYROLL-JSON-END */";
    const real = readFileSync(join(ROOT, "app/src/data/payroll.ts"), "utf8");
    writeFileSync(payrollFile, real);
    expect(payrollCmd.startsWith(`${AB} payroll-refresh '{`)).toBe(true);
    const r = run(payrollCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({ ok: true, milestones: 12, totals: { done: 86, in_progress: 10, left: 257, total: 343 }, updated_at: "2026-11-23T18:35:00.000Z" });
    // The live file moves with each refresh, so compare the wrapper, then a second run byte for byte.
    const once = readFileSync(payrollFile, "utf8");
    expect(once.slice(0, once.indexOf(PA))).toBe(real.slice(0, real.indexOf(PA)));
    expect(once.slice(once.indexOf(PZ))).toBe(real.slice(real.indexOf(PZ)));
    expect(run(payrollCmd).status).toBe(0);
    expect(readFileSync(payrollFile, "utf8")).toBe(once);
    expect(real.indexOf(PA)).toBeGreaterThan(0);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"payroll-refresh","milestones":12\}/);
  });

  it("payroll-testable: as written, upserts into the temp payroll-testable.ts; a second run updates it and keeps added_at and testable_at", () => {
    const TA = "/* TESTABLE-JSON-START */";
    const TZ = "/* TESTABLE-JSON-END */";
    const real = readFileSync(join(ROOT, "app/src/data/payroll-testable.ts"), "utf8");
    const seed = real.slice(0, real.indexOf(TA) + TA.length) + "\n" + JSON.stringify({ updated_at: "2026-11-24T15:00:00.000Z", items: [] }, null, 2) + "\n" + real.slice(real.indexOf(TZ));
    writeFileSync(testableFile, seed);
    const items = () => {
      const s = readFileSync(testableFile, "utf8");
      return JSON.parse(s.slice(s.indexOf(TA) + TA.length, s.indexOf(TZ))).items;
    };
    expect(testableCmd.startsWith(`${AB} payroll-testable '{"upsert":`)).toBe(true);
    const r = run(testableCmd);
    expect(r.status).toBe(0);
    expect(r.json()).toEqual({ ok: true, mode: "upsert", items: 1, added: 1, updated: 0, removed: 0, updated_at: expect.any(String) });
    const [first] = items();
    expect(first).toEqual({
      title: "Payroll documents modal",
      where: "/payroll/123/documents",
      how_to_test: "Open a payroll, click Documents and upload a PDF.",
      milestone: "ROWS-5684",
      ticket: "ROWS-6001",
      pr_url: "https://github.com/ROWSHR/rows-frontend/pull/1900",
      added_at: expect.any(String),
      testable_at: expect.any(String),
    });
    expect(Math.abs(Date.parse(first.added_at) - Date.now())).toBeLessThan(60_000);
    expect(Math.abs(Date.parse(first.testable_at) - Date.now())).toBeLessThan(60_000);
    expect(run(testableCmd).json()).toMatchObject({ items: 1, added: 0, updated: 1 });
    expect(items()).toEqual([first]);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"payroll-testable","mode":"upsert","items":1\}/);

    // A full replace with no items and the seed's updated_at gives the seed back byte for byte.
    expect(run(`${AB} payroll-testable '{"items":[],"updated_at":"2026-11-24T15:00:00.000Z"}'`).json()).toMatchObject({ mode: "replace", items: 0, removed: 1 });
    expect(readFileSync(testableFile, "utf8")).toBe(seed);
  });

  it("documents-refresh and documents-testable run as written", () => {
    for (const name of ["documents", "documents-testable"]) {
      const source = readFileSync(join(ROOT, `app/src/data/${name}.ts`), "utf8");
      writeFileSync(join(appDir, `src/data/${name}.ts`), source);
    }
    const refresh = run(documentsCmd);
    expect(refresh.status).toBe(0);
    expect(refresh.json()).toEqual({
      ok: true, tickets: 1, counts: { done: 0, in_progress: 1, left: 1, total: 1 }, updated_at: "2026-12-02T13:00:00.000Z",
    });
    const testable = run(documentsTestableCmd);
    expect(testable.status).toBe(0);
    expect(testable.json()).toMatchObject({ ok: true, mode: "upsert", removed: 0 });
    expect(readFileSync(join(appDir, "src/data/documents-testable.ts"), "utf8")).toContain('"where": "https://example.rowstest.com/library"');
  });

  const readTodos = (): Todos => {
    const s = readFileSync(todosFile, "utf8");
    return JSON.parse(s.slice(s.indexOf(DA) + DA.length, s.indexOf(DZ)));
  };
  // Runs a refused todo command and checks the exit code, the message, and that todos.ts did not change.
  const refusedTodo = (cmd: string, code: number, msg: RegExp) => {
    const before = readFileSync(todosFile, "utf8");
    const r = run(cmd);
    expect([cmd, r.status]).toEqual([cmd, code]);
    expect(r.err).toMatch(msg);
    expect(readFileSync(todosFile, "utf8")).toBe(before);
  };

  it("todo-add, todo-update, todo-comment, todo-done, todo-reopen and todo-list: as written", () => {
    const boardBefore = readFileSync(file, "utf8");
    const add = run(todoAddCmd);
    expect(add.status).toBe(0);
    const t: Todo = add.json().todo;
    expect(Object.keys(add.json())).toEqual(["ok", "todo"]);
    expect(t).toEqual({ id: "call-fuchs", name: "call Fuchs", priority: "urgent", comments: [], created_at: expect.any(String), updated_at: t.created_at });
    expect(readTodos().items).toEqual([t]);
    expect(readTodos().updated_at).not.toBe("2026-11-26T15:00:00.000Z");
    // The wrapper outside the markers is untouched, board.ts too; the add is logged.
    const s = readFileSync(todosFile, "utf8");
    expect(s.slice(0, s.indexOf(DA))).toBe(todosSeed.slice(0, todosSeed.indexOf(DA)));
    expect(s.slice(s.indexOf(DZ))).toBe(todosSeed.slice(todosSeed.indexOf(DZ)));
    expect(readFileSync(file, "utf8")).toBe(boardBefore);
    expect(readFileSync(abLog, "utf8")).toMatch(/"op":"todo-add","id":"call-fuchs"\}/);

    const upd = run(todoUpdateCmd);
    expect(upd.status).toBe(0);
    const u: Todo = upd.json().todo;
    expect(u).toEqual({ ...t, description: "Ask about the lease renewal", priority: "high", updated_at: expect.any(String) });

    const com = run(todoCommentCmd);
    expect(com.status).toBe(0);
    expect(com.json().comment).toEqual({ id: expect.stringMatching(/^c-[0-9a-f]{8}$/), text: "Left a voicemail at 3:05", author: "Six", at: expect.any(String) });
    expect(readTodos().items[0].comments).toEqual([com.json().comment]);
    // Without an author, a comment is by "bot".
    expect(run(`${AB} todo-comment '{"id":"call-fuchs","text":"Second note"}'`).json().comment.author).toBe("bot");

    const list = run(todoListCmd);
    expect(list.status).toBe(0);
    expect(list.json()).toEqual(readTodos().items);

    const done = run(todoDoneCmd);
    expect(done.status).toBe(0);
    expect(done.json()).toMatchObject({ ok: true, status: "done", todo: { id: "call-fuchs", done_at: expect.any(String) } });
    expect(Math.abs(Date.parse(done.json().todo.done_at) - Date.now())).toBeLessThan(60_000);
    expect(run(todoDoneCmd).json()).toEqual({ ...done.json(), status: "already-done" });
    expect(run(`${AB} todo-list --view done`).json().map((x: Todo) => x.id)).toEqual(["call-fuchs"]);

    const reopen = run(todoReopenCmd);
    expect(reopen.status).toBe(0);
    expect(reopen.json()).toMatchObject({ ok: true, status: "reopened" });
    expect(reopen.json().todo).not.toHaveProperty("done_at");
    expect(run(todoReopenCmd).json()).toMatchObject({ status: "already-open" });
    for (const op of ["todo-update", "todo-comment", "todo-done", "todo-reopen"]) expect(readFileSync(abLog, "utf8")).toContain(`"op":"${op}","id":"call-fuchs"`);
  });

  it("todo-add: subtasks one level deep; generated ids; stdin input; quick with explicit fields", () => {
    expect(run(todoAddCmd).status).toBe(0);
    const sub = run(`${AB} todo-add '{"name":"Find the lease PDF","parent_id":"call-fuchs"}'`).json().todo;
    expect(sub).toMatchObject({ name: "Find the lease PDF", parent_id: "call-fuchs", priority: "medium" });
    expect(sub.id).toMatch(/^find-the-lease-pdf-[0-9a-f]{6}$/);
    refusedTodo(`${AB} todo-add '{"name":"Too deep","parent_id":"${sub.id}"}'`, 2, new RegExp(`^ab: todo-add: parent_id ${sub.id} is a subtask itself; subtasks go one level deep`));
    refusedTodo(`${AB} todo-update '{"id":"call-fuchs","parent_id":"${sub.id}"}'`, 2, /is a subtask itself/);

    // Completing the parent leaves the subtask open.
    expect(run(todoDoneCmd).status).toBe(0);
    expect(readTodos().items.find((x) => x.id === sub.id)).not.toHaveProperty("done_at");
    // A parent with subtasks cannot become a subtask; a cleared parent_id makes the subtask top-level.
    expect(run(`${AB} todo-add '{"id":"other-parent","name":"Other parent"}'`).status).toBe(0);
    refusedTodo(`${AB} todo-update '{"id":"call-fuchs","parent_id":"other-parent"}'`, 2, /call-fuchs has subtasks, so it cannot become a subtask/);
    expect(run(`${AB} todo-update '{"id":"${sub.id}","parent_id":null,"description":"In the drawer"}'`).json().todo).not.toHaveProperty("parent_id");
    expect(run(`${AB} todo-update '{"id":"${sub.id}","description":null}'`).json().todo).not.toHaveProperty("description");

    writeFileSync(join(home, "todo.json"), JSON.stringify({ quick: "renew passport tomorrow !low", name: "Renew passport", priority: "high" }));
    const fromStdin = run(`${AB} todo-add < todo.json`).json().todo;
    expect(fromStdin).toMatchObject({ name: "Renew passport", priority: "high" });
    expect(fromStdin).not.toHaveProperty("due");
    // A legacy explicit due is accepted and preserved when other fields change.
    const dated = run(`${AB} todo-add '{"quick":"p1","name":"Call the bank","due":{"date":"2027-01-04"}}'`).json().todo;
    expect(dated).toMatchObject({ name: "Call the bank", priority: "urgent", due: { date: "2027-01-04" } });
    expect(run(`${AB} todo-update '{"id":"${dated.id}","priority":"low"}'`).json().todo.due).toEqual(dated.due);
  });

  it("todo commands: refuse bad input with exit 2 and an unknown id with exit 5, todos.ts unchanged", () => {
    expect(run(todoAddCmd).status).toBe(0);
    const cases: [string, number, RegExp][] = [
      [`${AB} todo-add '{"quick":"p1"}'`, 2, /^ab: todo-add: quick add needs a name besides the priority/],
      [`${AB} todo-add '{"description":"x"}'`, 2, /^ab: todo-add: give name or quick/],
      [`${AB} todo-add '{"name":"  "}'`, 2, /^ab: todo-add: name must be a non-blank string/],
      [`${AB} todo-add '{"name":"${"x".repeat(201)}"}'`, 2, /^ab: todo-add: name is 201 chars; keep it to 200 or fewer/],
      [`${AB} todo-add '{"name":"x","priority":"p1"}'`, 2, /^ab: todo-add: priority must be urgent, high, medium or low/],
      [`${AB} todo-add '{"name":"x","due":{"date":"2026-02-30"}}'`, 2, /^ab: todo-add: due\.date must be a real calendar date written YYYY-MM-DD/],
      [`${AB} todo-add '{"name":"x","due":{"date":"2026-12-01","time":"25:00"}}'`, 2, /^ab: todo-add: due\.time must be HH:MM/],
      [`${AB} todo-add '{"name":"x","due":{"date":"2026-12-01","tz":"UTC"}}'`, 2, /^ab: todo-add: due has unknown key tz/],
      [`${AB} todo-add '{"name":"x","due":"2026-12-01"}'`, 2, /^ab: todo-add: due must be/],
      [`${AB} todo-add '{"name":"x","color":"red"}'`, 2, /^ab: todo-add: unknown key color \(allowed: id, name, description, priority, due, parent_id, quick\)/],
      [`${AB} todo-add '{"name":"x","parent_id":"nope"}'`, 2, /^ab: todo-add: parent_id nope is not a to-do/],
      [`${AB} todo-add '{"id":"call-fuchs","name":"x"}'`, 2, /^ab: todo-add: id call-fuchs is already a to-do/],
      [`${AB} todo-add '{"id":"Bad Id","name":"x"}'`, 2, /^ab: todo-add: id must be lowercase kebab/],
      [`${AB} todo-add '{"name":}'`, 2, /^ab: todo-add: input is not valid JSON/],
      [`${AB} todo-add '["x"]'`, 2, /^ab: todo-add: (input must be a JSON object|usage)/],
      [`${AB} todo-update '{"id":"call-fuchs"}'`, 2, /^ab: todo-update: give at least one of name, description, priority, due, parent_id/],
      [`${AB} todo-update '{"id":"call-fuchs","name":null}'`, 2, /^ab: todo-update: name must be a non-blank string/],
      [`${AB} todo-update '{"id":"call-fuchs","parent_id":"call-fuchs"}'`, 2, /^ab: todo-update: a to-do cannot be its own parent/],
      [`${AB} todo-update '{"name":"x"}'`, 2, /^ab: todo-update: id is required/],
      [`${AB} todo-update '{"id":"nope","name":"x"}'`, 5, /^ab: todo-update: no to-do nope/],
      [`${AB} todo-comment '{"id":"call-fuchs","text":"  "}'`, 2, /^ab: todo-comment: text must be a non-blank string/],
      [`${AB} todo-comment '{"id":"call-fuchs","text":"${"x".repeat(4001)}"}'`, 2, /^ab: todo-comment: text is 4001 chars; keep it to 4000 or fewer/],
      [`${AB} todo-comment '{"id":"call-fuchs","text":"x","author":"Six"}' --author Six`, 2, /^ab: todo-comment: give the author once/],
      [`${AB} todo-comment '{"id":"nope","text":"x"}'`, 5, /^ab: todo-comment: no to-do nope/],
      [`${AB} todo-done '{"id":"nope"}'`, 5, /^ab: todo-done: no to-do nope/],
      [`${AB} todo-done call-fuchs`, 2, /^ab: todo-done: usage/],
      [`${AB} todo-reopen '{"id":"call-fuchs","at":"now"}'`, 2, /^ab: todo-reopen: unknown key at/],
      [`${AB} todo-reopen '{"id":"nope"}'`, 5, /^ab: todo-reopen: no to-do nope/],
      [`${AB} todo-list --view week`, 2, /^ab: todo-list: usage: ab todo-list \[--view today\|upcoming\|done\|all\]/],
      [`${AB} todo-list extra`, 2, /^ab: todo-list: usage/],
    ];
    for (const [cmd, code, msg] of cases) refusedTodo(cmd, code, msg);
    // No temp or lock files are left behind.
    expect(readdirSync(join(appDir, "src/data")).filter((f) => !f.endsWith(".ts"))).toEqual([]);
  });

  it("todo commands refuse a todos.ts without its markers (exit 2); check flags it; a missing one is not a check problem", () => {
    writeFileSync(todosFile, "export const todos = {};\n");
    refusedTodo(todoAddCmd, 2, /^ab: todos file needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker: .*todos\.ts; refusing to read or write it/);
    refusedTodo(todoListCmd, 2, /todos file needs exactly one TODOS-JSON-START/);
    const check = run(`${AB} check`);
    expect(check.status).toBe(1);
    expect(check.json().problems).toEqual([expect.stringMatching(/^todos file needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker: /)]);
    expect(run(openCmd).json().problems).toEqual(check.json().problems);
    writeFileSync(todosFile, todosSeed.replace('"items": []', '"items": ['));
    expect(run(`${AB} check`).json().problems).toEqual([expect.stringMatching(/^todos file JSON does not parse/)]);
    rmSync(todosFile);
    expect(run(`${AB} check`).status).toBe(0);
    expect(run(todoDoneCmd).status).toBe(2);
    expect(run(todoDoneCmd).err).toMatch(/^ab: todos file not found: /);
  });
});
