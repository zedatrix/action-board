#!/usr/bin/env node
// ab: the ONLY supported way for Six to raise, answer, clear, restore or check a decision on
// Ethan's Action Board (~/action-board/app/src/data/board.ts, served at :8085).
// Blocking: a card is blocking only when a named piece of in-flight work (a specific open PR, merge or task being actively
// driven) cannot move until Ethan answers. Rules or process questions, optional proofs, and cards older than a day or two
// are not blocking. A blocking card names that work in "blocks".
// `ab raise` writes the board, confirms the live server serves it, and only then prints
// the chat-card payload. No board write => no card text => no chat-only decision.
//
//   ab raise '<json>' | ab raise < decision.json   -> prints {"card":{...}} on success
//     Stored fields: id, title, card_ref, link, context, question, ... ("link", when given, also fills a missing card_ref).
//     checked_against (required): 1 to 30 non-blank strings naming PRs (URLs or #2283), plan paths, prior card ids,
//       or ethan-decisions:<index>. Refuses cards already covered by PRs or other cards (exit 4). An open PR sharing
//       only a ROWS ticket never covers a card that has its own subject PR (link or card_ref). A merged or closed PR
//       covers only as the subject or when named in blocks, never when only mentioned in the text or checked_against.
//     PR state unreadable: exit 3. GitHub rate limit on GraphQL and the REST fallback, still after one short backoff
//       and retry: exit 6, "ab: raise: GitHub rate limit (GraphQL and REST), retry after HH:MM ET" (board untouched).
//     supersedes (optional): the id of an earlier card Ethan answered with a custom correction
//       (ab answer --custom or a free-text app answer); coverage then skips that one card.
//     Link guard (exit 2 "ab: raise: ...", board untouched): a card_ref or link on github.com must be exactly
//       https://github.com/ROWSHR/<repo>/pull/<number>, one on linear.app https://linear.app/rows/issue/<KEY-N>
//       (legacy rowsone workspace URLs are also accepted; either may go on with / ? #).
//       A card_ref that is a bare PR ref (#1550, rows-frontend#1550) or ticket key
//       (ROWS-1234) must match the link (same kind, number, repo when named, key). A bare ref without a link is allowed.
//     Law q, NO DECISION CARD WITHOUT ITS LINK (exit 2, board untouched): every PR or ticket named in title, context,
//       or question needs its exact URL in link, in card_ref, or in the card text. An explicit link must be a valid PR
//       or issue URL. Text ticket keys have 2 to 10 letters before the dash, excluding UTF, ISO, COVID, SHA and X.
//     Ethan must understand the card cold, so raise refuses (exit 2, board untouched) a card that does not say what it is about:
//     "context" (required, shown first): 1 to 3 sentences, max 600 chars, at least 6 plain words besides ids (ROWS-1234, #123,
//       URLs). Say what the item is in plain words (feature or screen, not just an id) and what happened that needs Ethan's call.
//       Fenced Mermaid blocks count toward the 4600-char raw context limit only.
//     Optional "diagram": Mermaid source below the context, max 4000 chars after trimming. Omit to keep,
//       or pass null or an empty string to clear on re-raise.
//     "question" must name the thing. Refused: "the/this/that/these/those" + ticket|tickets|pr|prs|pull request|issue|card|bug|
//       fix|change|branch|item|one at the end, before punctuation, or before is|are|was|were|be|been|should|will|would|can|could|
//       go|get|stay|need|needs|has|have|do|does; the word "it" anywhere; "this"/"that" at the end or before punctuation.
//       "What should happen to the ticket?" and "Send it back to Example?" fail; "Close the emergency contact Address asterisk ticket?" passes.
//     "title" (required, stored, shown bold at the top of the card): a SHORT topic, one line, max 60 chars, at least two
//       plain words besides ids and the words pr, ticket, issue ("ROWS-5054" fails; "Payroll guarded write merge order" passes).
//       A re-raise replaces it with the new payload's title.
//     {"id":"rows5054-close","title":"ROWS-5054 Emergency contact Address asterisk","link":"https://linear.app/rows/issue/ROWS-5054",
//      "context":"Ticket ROWS-5054 asks for a required
//      asterisk on the Address field of the employee emergency contact form. Product (Example) says Address is optional, so the
//      ticket asks for something product does not want.","question":"Close the emergency contact Address asterisk ticket?",
//      "what_happens_after":"Six closes ROWS-5054 with a note.","options":[{"id":"close","label":"Close it"},{"id":"keep","label":"Keep it"}],"blocking":false}
//     optional "details": short structure shown under the question. Each entry is a bullet string, or a
//     labeled list {"label":"...","items":["...",...],"ordered":true|false}. Keep "question" a short headline.
//     "details":["Reads CRM contacts nightly",{"label":"Defaults","items":["Sync every 24h","Read-only"]},{"label":"Tradeoffs","ordered":true,"items":["Cheaper","Slower to show changes"]}]
//     "blocking" (required, stored): true only for a blocking card (definition above), else false. Missing or not a
//     boolean: exit 2, board untouched. true forces priority "high": a passed "medium" or "low" is refused (exit 2), and a
//     re-raise with true upgrades the stored priority to high. Cards raised before this field have none (unknown).
//     "blocks" (stored trimmed): the in-flight work this card blocks, e.g. "PR #1461 hired application guard merge".
//     Required with blocking:true (non-empty after trim, max 200 chars); refused with blocking:false; else exit 2, board
//     untouched. A re-raise with blocking:false drops it. Printed on the card and in open (null when absent).
//     optional "priority": "high", "medium" or "low" (anything else: exit 2, board untouched). Left out: a new card is stored
//     without it (medium) unless blocking; a re-raise keeps the stored one. The printed card carries the effective priority
//     ("medium" if none), blocking and blocks.
//   ab answer <id> <opt[,opt]> --by chat|app [--at ISO]
//   ab answer <id> --custom "text" --by chat|app [--at ISO]
//   ab lint-card '<json>' | ab lint-card < decision.json -> runs raise payload checks without accessing the board.
//     Prints {"ok":true} or {"ok":false,"law":"q","error":...} for law q refusals (exit 2).
//   ab clear <id> --reason "why"                    (tombstoned: raise refuses it later) -> {"ok","status":"cleared","id"}
//                                                      the tombstone line in .ab-cleared.jsonl is {id, reason, at, card}: card is
//                                                      the removed decision as it was (lines from before this have no card).
//                                                      The app's "Not relevant anymore" control clears with --reason "not relevant".
//   ab restore <id>                                 puts the card saved by the latest clear back at the end of decisions (answer
//                                                      dropped; priority, created_at, updated_at kept) and appends {id, restored, at}
//                                                      to the tombstones, so raise accepts the id again -> {"ok","status":"restored","id"}
//                                                      nothing cleared (or already restored) exit 5; cleared without a saved card,
//                                                      or already on the board, exit 4
//   ab priority <id> <high|medium|low>              sets only that open card's priority (its updated_at stays)
//                                                      -> {"ok","id","priority","was","live"}; unknown id exit 5, answered exit 4,
//                                                      medium or low on a card stored with blocking:true exit 2 (blocking cards stay high)
//   ab open                                         -> open decision ids, file vs served, file glance counts {waiting,tickets,others},
//                                                      priority_open {high,medium,low} and open_priority [{id,priority,blocking,blocks}]
//                                                      (missing priority = medium, missing blocking/blocks = null); problems lists an open
//                                                      blocking:true card that is not high or has no blocks, and more than AB_MAX_HIGH
//                                                      (default 10) open high cards (a flood of high cards hides the real blockers)
//   ab check [--chat id1,id2]                       -> same as open; exit 1 on any mismatch or problem
//   ab glance < glance.json                         ({"waiting":[...],"tickets":[...],"others":[...]}; replaces the glance;
//                                                      others is optional (missing = []), each {title,author,who,link},
//                                                      non-blank strings, link http(s)) -> {"ok","live","counts":{waiting,tickets,others}}
//                                                      waiting and others items may carry base, head (non-blank strings: the PR's
//                                                      branches, for the PRs tab sections), hot (boolean), hot_by and hot_at
//                                                      (non-blank strings). An item whose canonical PR link has an entry in the
//                                                      board's hot map gets that entry (hot:true sets hot, hot:false drops it, plus
//                                                      hot_by/hot_at), over any incoming hot. Other items: an explicit hot wins, else
//                                                      an item with no hot key whose link was hot in the file keeps hot:true.
//   ab hot <pr-url> [--by name] | ab unhot <pr-url> [--by name]
//                                                      url: https://github.com/ROWSHR/<repo>/pull/<n> (a trailing / ? # is dropped:
//                                                      that canonical URL is the key); by: letters, digits, _ or -, max 32, default
//                                                      cli; else exit 2. Sets board.hot[url] = {hot:true|false,by,at} (unhot keeps a
//                                                      hot:false entry so it sticks across glance refreshes) and, on every glance
//                                                      PR with that link, sets / removes hot:true and sets hot_by, hot_at. A URL in
//                                                      no glance list just records the entry. -> {"ok","live","section","item","mark",
//                                                      "status":"changed"|"unchanged"} (section/item null when not in the glance;
//                                                      waiting first). Changed: appends {"at","kind":"hot"|"unhot","url","by"} to the
//                                                      event log after the board write; unchanged (entry already that value): no
//                                                      write, no event.
//   ab hotfix-track <pr-url> | ab hotfix-untrack <pr-url>
//                                                      add/remove a pin in app/.hotfix-pins.json. Open pinned PRs
//                                                      appear in Hotfixes. -> {"ok","url","status":"changed"|"unchanged"}
//   ab hotfix-list                                  -> JSON array of pinned GitHub PR URLs, including closed PRs
//   ab lint                                         -> {ok,failing:[{id,problems}],stale:[{id,covered_by}],unknown:[{id,error}]}
//                                                      Sweeps open cards. Exit 1 if any fail validation or are covered by PRs.
//   ab backfill-titles < map.json                   one-shot: {"<decision id>":"<title>"} sets the title on open cards that have
//                                                      none (same title rules; any invalid title: exit 2, nothing written;
//                                                      card stamps unchanged) -> {"ok","wrote","set","unknown","skipped_answered",
//                                                      "skipped_has_title","still_missing"}
//   ab backfill-stamps [--dry-run]                  one-shot: fill missing created_at/updated_at from .ab-log.jsonl
//                                                      -> {"ok","dry_run","wrote","stamped","blank","no_history","unchanged","counts"}
//   ab payroll-refresh '<json>' | ab payroll-refresh [-] < payroll.json
//                                                      rewrites the milestones in payroll.ts (the Payroll project tab) from
//                                                      {"updated_at":"<ISO, optional, default now>","milestones":[{"id":"ROWS-5231",
//                                                      "done":17,"in_progress":0,"left":1,"total":18,"key"?,"title"?,"url"?},...]}
//                                                      Rows follow the input order. key/title/url are kept from payroll.ts for a known
//                                                      id (url defaults to https://linear.app/rows/issue/<id>); a new id needs key and
//                                                      title. Strict (exit 2, payroll.ts unchanged): milestones a non-empty array, ids
//                                                      ROWS-<n> and unique, counts non-negative integers, in_progress <= left,
//                                                      done + left == total. -> {"ok","milestones","totals":{done,in_progress,left,total},"updated_at"}
//   ab payroll-testable '<json>' | ab payroll-testable [-] < testable.json
//                                                      rewrites "Testable in the UI" (Payroll project tab) in payroll-testable.ts.
//                                                      Input is exactly one of {"items":[...]} (full replace) or {"upsert":[...],
//                                                      "remove"?:["ROWS-1"]} (merge by ticket: a known ticket is replaced in place, a
//                                                      new one is added at the end, remove drops stored tickets), plus "updated_at"?
//                                                      (ISO, default now). Item: {"title","where","how_to_test","milestone":"ROWS-<n>",
//                                                      "ticket":"ROWS-<n>","pr_url":"https://github.com/...","added_at"?,"testable_at"?}. where is a
//                                                      page path ("/payroll/123/documents") or a full https URL on payroll-dev.rowstest.com;
//                                                      how_to_test max 300 chars; ticket unique. added_at: given, else the stored one for a
//                                                      known ticket, else now. testable_at uses the stored ISO time, else the given one, else now.
//                                                      Strict (exit 2, file unchanged): unknown keys, duplicate
//                                                      tickets, items with upsert, remove without upsert, removing a ticket not stored.
//                                                      -> {"ok","mode":"replace"|"upsert","items","added","updated","removed","updated_at"}
//   ab payroll-path '<json>' | ab payroll-path [-] < path.json
//                                                      replaces "Path to payroll run" in payroll-path.json.
//                                                      Input: {"rows":[...]} or [...], with depends_on as step numbers.
//                                                      Up to 40 rows, unique orders and URLs. Empty clears. Writes in order and stamps now.
//   ab documents-refresh '<json>' | ab documents-refresh [-] < documents.json
//                                                      replaces the epic and tickets in documents.ts from
//                                                      {"updated_at"?,"parent":{id,title,url?},"tickets":[{id,title,status,status_type,label?}]}.
//                                                      IDs are unique ROWS-<n> or SYM-<n>; URLs default to https://linear.app/rows/issue/<id>.
//                                                      status_type: backlog|unstarted|started|completed|canceled. Drops canceled tickets
//                                                      and derives counts. -> {"ok","tickets","counts":{done,in_progress,left,total},"updated_at"}
//   ab crm-refresh '<json>' | ab crm-refresh [-] < crm.json
//                                                      same input and output as documents-refresh, writes crm.ts (lock crm.ts.lock).
//   ab documents-testable '<json>' | ab documents-testable [-] < testable.json
//                                                      same modes as payroll-testable, in documents-testable.ts. where must be a full
//                                                      https URL on a .rowstest.com subdomain; milestone is the epic id or another ROWS-<n>.
//   To-do list (todos.ts, the Board's "To-do" panel). JSON from the first argument when it starts with {, else stdin.
//   Strict: unknown keys, a blank or multi-line name over 200 chars, a priority other than urgent|high|medium|low,
//   or a parent_id that is not a top-level to-do: exit 2, todos.ts unchanged. Unknown id: exit 5.
//   Each prints {"ok":true,...,"todo":{...}}.
//   ab todo-add '{"name","description"?,"priority"?,"parent_id"?,"id"?,"quick"?}'
//                                                      quick ("call the vendor p1") is parsed by app/src/quickadd.ts, the
//                                                      Board's parser; explicit fields win. name or quick required. priority
//                                                      defaults to medium; id (lowercase kebab) defaults to slug(name)-<6 hex>
//   ab todo-update '{"id",<any of name, description, priority, parent_id>}'   null clears description and parent_id
//   ab todo-comment '{"id","text","author"?}' [--author name]   text non-blank, max 4000; author defaults to "bot"
//   ab todo-done '{"id"}'                           sets done_at (subtasks stay as they are); already done -> "status":"already-done"
//   ab todo-reopen '{"id"}'                         clears done_at; already open -> "status":"already-open"
//   ab todo-list [--view today|upcoming|done|all]   -> JSON array (legacy filters; default all)
// Stamps: a new raise sets created_at (given or now) and updated_at = created_at ("added" on the card). A re-raise replaces
// the card in place (same slot), keeps its created_at (a given one is ignored) and sets updated_at = now; so does answer.
// updated_at is set by ab only, so raise refuses it as input.
// Writes are serialized by a lock dir (board.ts.lock: wait up to 10s then exit 5; stale after 30s) and replace board.ts
// atomically (unique temp file, fsync, rename). A corrupt board (not exactly one START/END marker) is refused, exit 2.
// payroll-refresh uses the same lock and atomic replace on payroll.ts (lock payroll.ts.lock); payroll-testable on
// payroll-testable.ts (lock payroll-testable.ts.lock); payroll-path on payroll-path.json (lock payroll-path.json.lock);
// the Documents commands on documents.ts and
// documents-testable.ts (locks documents.ts.lock and documents-testable.ts.lock); the todo-* commands on todos.ts (lock todos.ts.lock).
// A todos.ts without exactly one TODOS-JSON-START/END marker is refused by the todo commands (exit 2) and flagged by check.
// Env: AB_FILE (board.ts), AB_PAYROLL_FILE (default payroll.ts next to AB_FILE), AB_TESTABLE_FILE (default
// payroll-testable.ts next to AB_PAYROLL_FILE), AB_PATH_FILE (default payroll-path.json next to AB_PAYROLL_FILE),
// AB_DOCUMENTS_FILE (default documents.ts next to AB_FILE), AB_CRM_FILE (default crm.ts next to AB_FILE),
// AB_DOCUMENTS_TESTABLE_FILE (default documents-testable.ts next to AB_DOCUMENTS_FILE), AB_TODOS_FILE (default todos.ts next to AB_FILE),
// AB_EVENTS_FILE (the hot/unhot event log, append-only JSON lines; default data/events.jsonl in the repo, next to bin/),
// AB_URL (default http://127.0.0.1:8085). Pins live in app/ beside src/ (relative to AB_FILE when set).
// AB_MAX_HIGH (open high cards allowed before check flags a flood; positive integer, default 10), AB_NO_SERVER=1 (tests).
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOTFIX_PINS_FILE, parseHotfixPin, readHotfixPins } from "../app/server/hotfixPins.mjs";
import { linearIssueId } from "../app/server/linearIssues.mjs";

const FILE = process.env.AB_FILE || process.env.HOME + "/action-board/app/src/data/board.ts";
const URL_ = process.env.AB_URL || "http://127.0.0.1:8085";
const MAX_HIGH = Number(process.env.AB_MAX_HIGH ?? 10);
const TOMB = path.join(path.dirname(FILE), "..", "..", ".ab-cleared.jsonl");
const LOG = path.join(path.dirname(FILE), "..", "..", ".ab-log.jsonl");
const A = "/* BOARD-JSON-START */", Z = "/* BOARD-JSON-END */";
const PAYROLL_FILE = process.env.AB_PAYROLL_FILE || path.join(path.dirname(FILE), "payroll.ts");
const PA = "/* PAYROLL-JSON-START */", PZ = "/* PAYROLL-JSON-END */";
const TESTABLE_FILE = process.env.AB_TESTABLE_FILE || path.join(path.dirname(PAYROLL_FILE), "payroll-testable.ts");
const PATH_FILE = process.env.AB_PATH_FILE || path.join(path.dirname(PAYROLL_FILE), "payroll-path.json");
const DOCUMENTS_FILE = process.env.AB_DOCUMENTS_FILE || path.join(path.dirname(FILE), "documents.ts");
const CRM_FILE = process.env.AB_CRM_FILE || path.join(path.dirname(FILE), "crm.ts");
const DOCUMENTS_TESTABLE_FILE = process.env.AB_DOCUMENTS_TESTABLE_FILE || path.join(path.dirname(DOCUMENTS_FILE), "documents-testable.ts");
const TODOS_FILE = process.env.AB_TODOS_FILE || path.join(path.dirname(FILE), "todos.ts");
const DA = "/* TODOS-JSON-START */", DZ = "/* TODOS-JSON-END */";
// The app's shared to-do code (quick-add parser, views), loaded with Node's type stripping.
const APP_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "src");
const PINS_FILE = process.env.AB_FILE
  ? path.join(path.dirname(FILE), "../..", HOTFIX_PINS_FILE)
  : path.join(APP_SRC, "..", HOTFIX_PINS_FILE);
const EVENTS_FILE = process.env.AB_EVENTS_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "events.jsonl");
const TESTABLE_HOST = "payroll-dev.rowstest.com";
const LINEAR_ISSUE = "https://linear.app/rows/issue/";
const ALLOWED = new Set(["id", "title", "card_ref", "link", "context", "diagram", "question", "what_happens_after", "details", "options", "multiSelect", "allowCustom", "priority", "blocking", "blocks", "checked_against", "supersedes", "created_at"]);
const CARD_ID = /^[a-z0-9][a-z0-9-]{2,80}$/;
// Priority: missing (or anything else in a hand-edited file) means medium.
const PRIORITIES = ["high", "medium", "low"];
const isPriority = (v) => typeof v === "string" && PRIORITIES.includes(v);
const priorityOf = (d) => (isPriority(d.priority) ? d.priority : "medium");
// Blocking: true or false; a card raised before the field existed has none (null, unknown, never an error).
const blockingOf = (d) => (typeof d.blocking === "boolean" ? d.blocking : null);
const blockingError = (d) => d.blocking === true && d.priority !== "high" ? "blocking is true but priority is " + priorityOf(d) + "; blocking cards must be high (fix with ab priority " + d.id + " high)" : null;
const BLOCKS_RULE = "a card is blocking only when a named piece of in-flight work (a specific open PR, merge or task being actively driven) cannot move until Ethan answers";
const hasBlocks = (d) => typeof d.blocks === "string" && !!d.blocks.trim();
const blocksError = (d) => d.blocking === true && !hasBlocks(d) ? "blocking is true but blocks is empty: name the in-flight work it holds up, or raise " + d.id + " again with blocking:false" : null;

// Plain-words rules, shared by raise and lint. Each check returns an error that names the field, or null.
// Ids say nothing on their own: URLs, ROWS-1234 / ABC-123, #123.
const IDS = /https?:\/\/\S+|\b[A-Za-z]+-\d+\b|#\d+/g;
const words = (s) => s.replace(IDS, " ").match(/\p{L}+/gu) || [];
const EXAMPLE = "the Emergency contact Address asterisk ticket";
const THING = "ticket|tickets|pr|prs|pull\\s+request|issue|card|bug|fix|change|branch|item|one";
const NEXT = "is|are|was|were|be|been|should|will|would|can|could|go|get|stay|need|needs|has|have|do|does";
const VAGUE = [
  // "the ticket?", "Should the PR be merged?"
  new RegExp(`\\b(?:the|this|that|these|those)\\s+(?:${THING})(?=\\s*$|\\s*[?.!,;:]|\\s+(?:${NEXT})\\b)`, "i"),
  /\bit\b/i,                                    // "Send it back to Example?"
  /\b(?:this|that)(?=\s*$|\s*[?.!,;:])/i,       // "Ship that?"
];
function contextError(c) {
  if (typeof c !== "string" || !c.trim()) return "context is required: 1 to 3 sentences saying what the item is in plain words (the feature or screen, not just an id) and what happened that needs Ethan's call";
  if (c.length > 4600) return "context is " + c.length + " chars; keep it to 4600 or fewer including Mermaid blocks";
  // Keep this fence syntax in sync with splitContextSegments in app/src/mermaid.ts.
  const t = c.replace(/^[ \t]*```mermaid[ \t]*\r?\n[\s\S]*?^[ \t]*```[ \t]*(?=\r?$)/gim, "").trim();
  if (t.length > 600) return "context is " + t.length + " chars; keep it to 600 or fewer (1 to 3 sentences)";
  const n = t.split(/[.!?](?=\s|$)/).filter((s) => s.trim()).length;
  if (n > 3) return "context has " + n + " sentences; keep it to 1 to 3 (put the rest in details)";
  if (words(t).length < 6) return "context needs at least 6 plain words besides ids: say what the item is (feature or screen) and what happened";
  return null;
}
function diagramError(val) {
  if (val === undefined || val === null) return null;
  if (typeof val !== "string") return "diagram must be a string or null";
  if (val.trim().length > 4000) return "diagram must be 4000 chars or fewer after trimming";
  return null;
}
function questionError(q) {
  if (typeof q !== "string" || !q.trim()) return "question is required";
  for (const re of VAGUE) { const m = q.match(re); if (m) return "question: \"" + m[0] + "\" is vague. Name the thing in plain words, for example \"" + EXAMPLE + "\"."; }
  return null;
}
const TITLE_EXAMPLE = "for example \"Payroll guarded write merge order\"";
function titleError(t) {
  if (typeof t !== "string" || !t.trim()) return "title is required: a short bold topic for the top of the card, " + TITLE_EXAMPLE;
  const s = t.trim();
  if (/[\r\n]/.test(t)) return "title must be one line (no line breaks), " + TITLE_EXAMPLE;
  if (s.length > 60) return "title is " + s.length + " chars; keep it to 60 or fewer, a short topic " + TITLE_EXAMPLE;
  if (words(s).filter((w) => !/^(pr|ticket|issue)$/i.test(w)).length >= 2) return null;
  return "title: \"" + s + "\" is only an id. Add plain words saying what it is, for example \"ROWS-1234 Emergency contact Address asterisk\".";
}
// The stored-field rules, shared by raise and lint.
const storedProblems = (d) => [contextError(d.context), questionError(d.question), titleError(d.title), diagramError(d.diagram)].filter(Boolean);

// Link guard (raise and re-raise). Idea and regexes from groupLinkError in Ari Bennett's agent-board
// (https://github.com/aribennett1/agent-board, MIT; see THIRD_PARTY_NOTICES.md), rewritten here to parse with URL.
// A card_ref that is a bare PR ref (#123, repo#123) or ticket key (ROWS-1234) names the card; its link is "link",
// else a card_ref that is a URL. Anything mentioning github.com / linear.app must be the exact PR / issue URL form,
// and a link given with a bare ref must point at that same PR or ticket. Returns an error or null.
const GH_FORM = "https://github.com/ROWSHR/<repo>/pull/<number>";
const LIN_FORM = "https://linear.app/rows/issue/<KEY-N>";
const LIN_WORKSPACES = ["rows", "rowsone"];
const PR_REF = /^([A-Za-z0-9._-]+)?#(\d+)$/, TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const prNumber = (digits) => digits.replace(/^0+(?=\d)/, "");
// The ref a string names: {kind:"pr",repo?,number} | {kind:"ticket",key} | null.
function bareRef(s) {
  const t = typeof s === "string" ? s.trim() : "";
  const m = PR_REF.exec(t);
  if (m) return { kind: "pr", repo: m[1] || null, number: prNumber(m[2]), text: t };
  return TICKET_KEY.test(t) ? { kind: "ticket", key: t.toUpperCase(), text: t } : null;
}
// A github.com / linear.app link checked segment by segment: {kind, repo?, number?, key?} or {error}. null when the
// string is not on (or posing as) either host.
function parseLink(field, s) {
  const raw = s.trim();
  let u = null;
  try { u = new URL(raw); } catch {}
  const host = u ? u.hostname.toLowerCase() : "";
  const kind = host === "github.com" ? "pr" : host === "linear.app" ? "ticket"
    : /github\.com/i.test(raw) ? "pr" : /linear\.app/i.test(raw) ? "ticket" : null;
  if (!kind) return null;
  const want = field + " must be a " + (kind === "pr" ? "GitHub PR URL of the form " + GH_FORM : "Linear issue URL of the form " + LIN_FORM);
  const bad = (why, shown = raw) => ({ error: want + ", got " + shown + " (" + why + ")" });
  if (!u) return bad("it must start with https://");
  if (u.username || u.password) return bad("it has credentials before the host", "a URL with user:password@");
  if (u.protocol !== "https:") return bad("it must use https://");
  const expectHost = kind === "pr" ? "github.com" : "linear.app";
  if (host !== expectHost || u.port || !new RegExp("^https://" + expectHost.replace(".", "\\.") + "(?:/|$)", "i").test(raw)) return bad("the host must be exactly " + expectHost);
  const seg = u.pathname.split("/").slice(1);
  if (kind === "pr") {
    if (seg[0]?.toLowerCase() !== "rowshr") return bad("the org must be ROWSHR, not " + (seg[0] || "missing"));
    if (!/^[A-Za-z0-9._-]+$/.test(seg[1] || "")) return bad("the repo is missing");
    if (seg[2] !== "pull") return bad("it must be a /pull/ URL, not " + (seg[2] ? "/" + seg[2] + "/" : "a repo page"));
    if (!/^\d+$/.test(seg[3] || "")) return bad("the PR number is missing");
    return { kind, repo: seg[1], number: prNumber(seg[3]) };
  }
  if (!LIN_WORKSPACES.includes(seg[0]?.toLowerCase())) return bad("the workspace must be rows, not " + (seg[0] || "missing"));
  if (seg[1] !== "issue") return bad("it must be an /issue/ URL");
  if (!TICKET_KEY.test(seg[2] || "")) return bad("the ticket key (KEY-N) is missing");
  return { kind, key: seg[2].toUpperCase() };
}
function linkError(ref, link, cardRef) {
  if (cardRef?.error) return cardRef.error;
  if (!ref || !link) return null;      // nothing to match: a bare ref without a link cannot be checked
  const name = (k) => k === "pr" ? "a GitHub PR URL" : "a Linear issue URL";
  const expected = ref.kind === "pr" ? GH_FORM.replace("<repo>", ref.repo || "<repo>").replace("<number>", ref.number) : LINEAR_ISSUE + ref.key;
  if (link.kind !== ref.kind) return "link is " + name(link.kind) + " but card_ref " + ref.text + " is a " + (ref.kind === "pr" ? "PR" : "ticket") + "; use " + expected;
  if (ref.kind === "ticket") return link.key === ref.key ? null : "link ticket " + link.key + " does not match card_ref " + ref.text;
  if (link.number !== ref.number) return "link PR number " + link.number + " does not match card_ref " + ref.text;
  if (ref.repo && ref.repo.toLowerCase() !== link.repo.toLowerCase()) return "link repo " + link.repo + " does not match card_ref " + ref.text;
  return null;
}

const LAW_Q = "law q: ";
const LAW_Q_NAME = "NO DECISION CARD WITHOUT ITS LINK";
// Limit ticket-shaped text to known key syntax and skip common terms such as UTF-8 and ISO-8601.
const NON_TICKET_PREFIXES = new Set(["UTF", "ISO", "COVID", "SHA", "X"]);
const TEXT_TICKET = /\b([a-z]{2,10})-\d+\b/gi;
const TEXT_PR = /\b(?:pr\s*#?|pull\s+)(\d+)\b|(?<![a-z0-9._-])([a-z0-9._-]*[a-z0-9_-][a-z0-9._-]*)?#(\d+)\b/gi;
const TEXT_URL = /\b(?:[a-z][a-z0-9+.-]*:\/\/|(?:github\.com|linear\.app)\/)[^\s<>"'\x60)\]]+/gi;

function lawQError(d, link, cardRef) {
  const fail = (message) => LAW_Q + message + " (" + LAW_Q_NAME + ")";
  if ("link" in d && (!link || link.error)) {
    return fail(link?.error ?? "link must be a PR or issue URL: use " + GH_FORM + " or " + LIN_FORM);
  }
  const links = [link, cardRef].filter((parsed) => parsed && !parsed.error);
  const refs = new Map();
  for (const field of ["title", "context", "question"]) {
    if (typeof d[field] !== "string") continue;
    let urlError;
    const prose = d[field].replace(TEXT_URL, (raw) => {
      const url = raw.replace(/[.,;:!?]+$/, "");
      // Other URLs may be useful context, such as GitHub Actions or repo pages.
      if (!/github\.com[^?#]*\/pull(?:[/?#]|$)|linear\.app[^?#]*\/issue(?:[/?#]|$)/i.test(url)) return " ";
      const parsed = parseLink(field, url);
      if (parsed?.error) urlError ??= parsed.error;
      else if (parsed) links.push(parsed);
      return " ";
    });
    if (urlError) return fail(urlError);
    const withoutPrRefs = prose.replace(TEXT_PR, (_text, namedNumber, repo, hashNumber) => {
      const number = prNumber(namedNumber ?? hashNumber);
      const name = repo ? repo + "#" + number : number;
      refs.set("PR " + name.toLowerCase(), { kind: "pr", repo, number });
      return " ";
    });
    for (const [text, prefix] of withoutPrRefs.matchAll(TEXT_TICKET)) {
      if (!NON_TICKET_PREFIXES.has(prefix.toUpperCase())) {
        const key = text.toUpperCase();
        refs.set("ticket " + key, { kind: "ticket", key });
      }
    }
  }
  for (const [name, ref] of refs) {
    const backed = links.some((url) => url.kind === ref.kind && (ref.kind === "pr"
      ? url.number === ref.number && (!ref.repo || url.repo.toLowerCase() === ref.repo.toLowerCase())
      : url.key === ref.key));
    if (backed) continue;
    const expected = ref.kind === "pr"
      ? GH_FORM.replace("<repo>", ref.repo ?? "<repo>").replace("<number>", ref.number)
      : LINEAR_ISSUE + ref.key;
    return fail("card names " + name + " but has no link to it; add \"link\":\"" + expected + "\" or include that URL in the card text");
  }
  return null;
}
// The canonical https://github.com/ROWSHR/<repo>/pull/<n> for a PR URL (a trailing /, ?query or #fragment dropped):
// {url} | {error} (a github.com URL the link guard refuses, or a PR sub-page like /files) | null (not a GitHub URL).
// The key of the board's hot map, and how glance PR links are matched to it.
function canonicalPr(s) {
  if (typeof s !== "string") return null;
  const p = parseLink("url", s);
  if (!p || p.error || p.kind !== "pr") return p?.error ? p : null;
  if (new URL(s.trim()).pathname.split("/").slice(5).some(Boolean)) return { error: "url must be a GitHub PR URL of the form " + GH_FORM + ", got " + s.trim() + " (nothing may follow the PR number but / ? #)" };
  return { url: "https://github.com/ROWSHR/" + p.repo + "/pull/" + p.number };
}
const prKey = (link) => canonicalPr(link)?.url ?? null;

const STOPWORDS = new Set("the a an and or to of in on for with is it be may should can do does open opens pr prs this that now its their from by at as so yes no".split(" "));
const tokens = (text) => new Set((text.toLowerCase().match(/\brows-\d+\b|[a-z0-9]{2,}/g) ?? []).filter((word) => !STOPWORDS.has(word)));
const ask = (d) => `${d.title ?? ""} ${d.question ?? ""}`;
const sharedTokens = (a, b) => [...a].filter((word) => b.has(word));
const cardPrKey = (d) => (prKey(d.link) ?? prKey(d.card_ref))?.toLowerCase();

const ghCache = new Map();
const ghRun = (args) => JSON.parse(execFileSync(process.env.AB_GH || "gh", args, {
  encoding: "utf8", timeout: 5000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"],
}));
const ghError = (e) => e.stderr?.trim() || e.message;

// `gh pr` reads GraphQL. When that quota is out, the same two reads (view, list) go through REST, which has its own quota.
function ghPrRest([verb, ...rest]) {
  const repo = rest[rest.indexOf("--repo") + 1];
  const shape = (pr) => ({ state: pr.merged_at ? "MERGED" : pr.state.toUpperCase(), mergedAt: pr.merged_at, closedAt: pr.closed_at });
  if (verb === "view") return shape(ghRun(["api", `repos/${repo}/pulls/${rest[0]}`]));
  const prs = [];
  for (let page = 1; page <= 3; page++) {
    const batch = ghRun(["api", `repos/${repo}/pulls?state=all&per_page=100&page=${page}`, "--jq", "map({number,title,state,created_at,merged_at,closed_at,html_url})"]);
    prs.push(...batch.map((pr) => ({ number: pr.number, title: pr.title, createdAt: pr.created_at, url: pr.html_url, ...shape(pr) })));
    if (batch.length < 100) break;
  }
  return prs;
}
const RATE_LIMIT = /rate limit/i;
const BACKOFF_CAP_MS = Number(process.env.AB_RL_BACKOFF_MS ?? 5000);
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// When either bucket comes back (ms epoch), from gh api rate_limit (which costs no quota); null if unknown.
function rateReset() {
  try {
    const { graphql, core } = ghRun(["api", "rate_limit"]).resources;
    return Math.min(graphql.reset, core.reset) * 1000;
  } catch { return null; }
}
// GitHub said "rate limit" on GraphQL and REST: once per ab run, both reads were retried after one short backoff.
let bothLimited = null;
// GraphQL quota out: read through REST. Both out: one backoff (capped; to the reset when that is sooner), one more try
// of each, then an error carrying retryAt so raise can exit 6 (rate limit), not 3 (server or state failure).
function ghPrLimited(args, why) {
  if (bothLimited) return bothLimited;
  const rest = () => { try { return ghPrRest(args); } catch (e) { return new Error(ghError(e)); } };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) {
      const reset = rateReset();
      sleepSync(Math.min(BACKOFF_CAP_MS, reset ? Math.max(0, reset - Date.now()) + 1000 : BACKOFF_CAP_MS));
      try { return ghRun(["pr", ...args]); } catch (e) { why = ghError(e); }
      if (!RATE_LIMIT.test(why)) return new Error(why);
    }
    const r = rest();
    if (!(r instanceof Error)) return r;
    if (!RATE_LIMIT.test(r.message)) return new Error(`${why} (REST fallback failed: ${r.message})`);
  }
  return (bothLimited = Object.assign(new Error("GitHub rate limit (GraphQL and REST)"), { retryAt: rateReset() }));
}
const etTime = (ms) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function ghPr(...args) {
  const key = args.join(" ");
  if (!ghCache.has(key)) {
    try {
      // Keep the writer's lock alive across multiple reads, each shorter than the lock's stale interval.
      if (held) fs.utimesSync(held, new Date(), new Date());
      ghCache.set(key, ghRun(["pr", ...args]));
    } catch (e) {
      const why = ghError(e);
      ghCache.set(key, RATE_LIMIT.test(why) ? ghPrLimited(args, why) : new Error(why));
    }
  }
  const result = ghCache.get(key);
  if (result instanceof Error) throw result;
  return result;
}

// The PRs and repos a card names. Only parsing: no gh reads, so raise and lint each decide what a PR's state means.
function prScope(d) {
  const repos = new Set(), named = new Map();
  // subject: the card's own PR (link, card_ref) or a PR named in blocks. Only those are looked up; a PR
  // only mentioned in the title, question, context or checked_against just widens the repo scan (Dec 10:
  // the #2189 card had to link merged sibling #2188 for law q and was refused as covered by it).
  const add = (owner, repo, number, subject) => {
    repo = repo.toLowerCase();
    if (owner.toLowerCase() === "rowshr") {
      owner = "ROWSHR";
      repos.add(repo);
    } else owner = owner.toLowerCase();
    if (number && subject) {
      number = prNumber(number);
      named.set(`https://github.com/${owner}/${repo}/pull/${number}`, { owner, repo, number });
    }
  };
  const link = typeof d.link === "string" ? parseLink("link", d.link) : null;
  const defaultRepo = link?.kind === "pr" ? link.repo : "rows-backend";
  // A bare #N has no repo of its own. Before it takes the link's repo (or rows-backend), it takes the repo of a PR URL on the card
  // that names N: the Dec 14 card linked BE #2489 and named FE #2058 by URL, and #2058 was looked up in rows-backend, where that number is a merged PR.
  const urlRepos = new Map();
  const repoOf = (repo, number) => repo ?? (urlRepos.get(number)?.size === 1 ? [...urlRepos.get(number)][0] : defaultRepo);
  const ref = bareRef(d.card_ref) ?? (typeof d.card_ref === "string" ? parseLink("card_ref", d.card_ref) : null);
  const primary = link?.kind === "pr" ? link : ref;
  const own = primary?.kind === "pr" ? `https://github.com/rowshr/${(primary.repo ?? defaultRepo).toLowerCase()}/pull/${primary.number}` : null;
  const checked = Array.isArray(d.checked_against) ? d.checked_against : [];
  for (const value of [d.link, d.card_ref, d.blocks, d.title, d.question, d.context, ...checked]) {
    if (typeof value !== "string") continue;
    const subject = value === d.link || value === d.card_ref || value === d.blocks;
    for (const [url] of value.matchAll(TEXT_URL)) {
      const m = /^https?:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9._-]+)(?:\/pull\/(\d+))?(?=$|[/?#])/i.exec(url.replace(/[.,;:!?]+$/, ""));
      if (m) {
        add(m[1], m[2], m[3], subject);
        if (m[3] && m[1].toLowerCase() === "rowshr") urlRepos.set(prNumber(m[3]), (urlRepos.get(prNumber(m[3])) ?? new Set()).add(m[2].toLowerCase()));
      }
    }
    for (const [, repo] of value.replace(TEXT_URL, " ").matchAll(/\bROWSHR\/([a-z0-9._-]+)\b/gi)) add("ROWSHR", repo);
  }
  if (typeof d.blocks === "string") {
    for (const [, repo, number] of d.blocks.replace(TEXT_URL, " ").matchAll(/(?:\b(rows-[a-z][a-z0-9-]*)\s+)?#(\d+)\b/gi)) {
      add("ROWSHR", repoOf(repo, prNumber(number)), number, true);
    }
  }
  for (const value of [d.card_ref, ...checked]) {
    const ref = bareRef(value);
    if (ref?.kind === "pr") add("ROWSHR", repoOf(ref.repo, ref.number), ref.number, value === d.card_ref);
  }
  return { repos, named, own, words: tokens(ask(d)) };
}

// lint only: an open card whose subject PR merged or closed, or a PR on its ticket or title opened after the card, is stale.
function staleCards(d) {
  const { repos, named, own, words } = prScope(d), covered = new Map();
  const describe = (url, pr, at) => `PR ${url} is ${pr.state}${at ? ` (${at})` : ""}`;
  for (const [url, { owner, repo, number }] of named) {
    const pr = ghPr("view", number, "--repo", `${owner}/${repo}`, "--json", "state,mergedAt,closedAt");
    if (!["OPEN", "CLOSED", "MERGED"].includes(pr?.state)) throw new Error(`invalid PR state for ${url}`);
    if (pr.state !== "OPEN") covered.set(url.toLowerCase(), describe(url, pr, pr.mergedAt || pr.closedAt));
  }
  // A shared ROWS ticket: a merged PR on the ask's or the blocked work's ticket covers the card (that work shipped). An open
  // one covers only a card with no subject PR of its own, and only through the ask: a card about its own PR is not a
  // duplicate of the open PR it unblocks (Dec 10: the #2400 card was refused by #2186, named only as the blocked ticket).
  const tickets = { MERGED: tokens(`${ask(d)} ${d.blocks ?? ""}`), OPEN: own ? new Set() : words };
  const since = Date.parse(d.created_at);
  for (const repo of repos) {
    const prs = ghPr("list", "--repo", `ROWSHR/${repo}`, "--state", "all", "--limit", "300", "--json", "number,title,state,createdAt,mergedAt,url");
    for (const pr of prs) {
      if (pr.state !== "OPEN" && pr.state !== "MERGED") continue;
      const key = `https://github.com/rowshr/${repo}/pull/${pr.number}`;
      if (key === own || covered.has(key) || !(Date.parse(pr.createdAt) > since)) continue;
      const title = tokens(pr.title);
      const shared = sharedTokens(words, title).filter((word) => !word.startsWith("rows-")); // a ticket counts only via tickets
      if (sharedTokens(tickets[pr.state], title).some((word) => word.startsWith("rows-")) || (shared.length >= 3 && shared.some((word) => /\d/.test(word)))) {
        covered.set(key, describe(pr.url, pr, pr.mergedAt || pr.createdAt));
      }
    }
  }
  return [...covered.values()];
}

// raise only: is this card a duplicate of something already asked? Never staleness: a merged or closed PR covers nothing here,
// so a follow-up on shipped work raises (BD-12, Dec 14: pbj-codes-master-hotfix-1214 was refused by merged #2485).
// Covers: an open or answered (not snoozed) card with the same ask, and an open PR carrying a ROWS ticket the ask names
// when the card has no subject PR of its own. Entries: {kind, ref, rule}.
function raiseDuplicates(d, decisions) {
  const { repos, named, own, words } = prScope(d), covered = [];
  // Subject PRs are still read so an unreadable PR exits 3 and a rate limit exits 6; their state covers nothing.
  for (const [url, { owner, repo, number }] of named) {
    if (typeof ghPr("view", number, "--repo", `${owner}/${repo}`, "--json", "state")?.state !== "string") throw new Error(`invalid PR state for ${url}`);
  }
  const tickets = new Set(own ? [] : [...words].filter((word) => word.startsWith("rows-")));
  // A ticket with no repo named could be on either side.
  for (const repo of tickets.size ? (repos.size ? repos : ["rows-backend", "rows-frontend"]) : []) {
    let prs;
    try { prs = ghPr("list", "--repo", `ROWSHR/${repo}`, "--state", "open", "--limit", "300", "--json", "number,title,state,url"); }
    catch (e) { log({ op: "raise_scan_skip", id: d.id, repo, error: e.message }); continue; }
    for (const pr of prs) {
      const hit = pr.state === "OPEN" && sharedTokens(tickets, tokens(pr.title))[0];
      if (hit) covered.push({ kind: "open_pr", ref: pr.url, rule: `names ticket ${hit.toUpperCase()}` });
    }
  }
  return [...covered, ...cardCoverage(d, decisions)];
}

const jaccard = (a, b) => { const shared = sharedTokens(a, b).length; return shared / (a.size + b.size - shared || 1); };
const choices = (d) => tokens((Array.isArray(d.options) ? d.options : []).map((o) => `${o?.id ?? ""} ${o?.label ?? ""}`).join(" "));

// Same decision: the asks (title + question) mostly match, or on the same PR they share 3+ words AND the choices overlap.
// Two cards on one PR share its subject words, so the choices tell a different decision from a reworded re-raise.
// Cards on two different PRs are never the same decision, however alike the asks read (be1833 vs be1764, Dec 14 2026).
function cardsRelated(d, other) {
  const words = tokens(ask(d)), theirs = tokens(ask(other)), link = cardPrKey(d), otherLink = cardPrKey(other);
  if (link && otherLink && link !== otherLink) return false;
  if (jaccard(words, theirs) >= 0.6) return true;
  return sharedTokens(words, theirs).length >= 3 && !!link && link === otherLink && jaccard(choices(d), choices(other)) >= 0.2;
}

// A reminder answer ("Remind me later", "Snooze until Monday", "Ask me later", a bare "Later") parks the ask without deciding it,
// so the reminder's re-raise is not covered by the card it re-asks. Anything else, "Later, after review" and "Not now" included, decided.
const SNOOZE_ANSWER = /^\s*(remind me\b|snooze\b|ask me (again )?(later|tomorrow|next)\b|later[.!]?\s*$)/i;
const isSnoozed = (answer) => typeof answer?.answer_label === "string" && SNOOZE_ANSWER.test(answer.answer_label);

function cardCoverage(d, decisions) {
  const covered = [];
  for (const other of decisions) {
    if (other.id === d.id || isSnoozed(other.answer)) continue;
    if (d.supersedes && other.id === d.supersedes && other.answer?.answer === "custom") continue;
    if (cardsRelated(d, other)) {
      covered.push(other.answer
        ? { kind: "answered_card", ref: other.id, rule: `same ask, answered: ${other.answer.answer_label} (${other.answer.answered_at})` }
        : { kind: "open_card", ref: other.id, rule: "same ask" });
    }
  }
  return covered;
}

// details: a non-empty array of non-blank strings or {label, items, ordered?} objects. Returns an error or null.
function detailsError(v) {
  if (!Array.isArray(v) || !v.length) return "details must be a non-empty array (leave it out when there is nothing)";
  for (let n = 0; n < v.length; n++) {
    const e = v[n], at = "details[" + n + "]";
    if (typeof e === "string") { if (!e.trim()) return at + " is a blank string"; continue; }
    if (!e || typeof e !== "object" || Array.isArray(e)) return at + " must be a string or {\"label\",\"items\",\"ordered\"?}";
    for (const k of Object.keys(e)) if (!["label", "items", "ordered"].includes(k)) return at + " has unknown key " + k + " (allowed: label, items, ordered)";
    if (typeof e.label !== "string" || !e.label.trim()) return at + ".label must be a non-empty string";
    if (!Array.isArray(e.items) || !e.items.length || e.items.some((x) => typeof x !== "string" || !x.trim())) return at + ".items must be a non-empty array of non-empty strings";
    if ("ordered" in e && typeof e.ordered !== "boolean") return at + ".ordered must be true or false";
  }
  return null;
}
// details as plain text lines for the chat card: "- item", "Label:", "1. item".
const detailsText = (v) => v.flatMap((e) => typeof e === "string" ? ["- " + e]
  : [e.label + ":", ...e.items.map((x, i) => (e.ordered ? i + 1 + ". " : "- ") + x)]).join("\n");

const die = (code, msg) => { fs.writeSync(2, "ab: " + msg + "\n"); process.exit(code); };
// Writers take LOCK before load() and hold it until save() is done (released before waiting on the server, or at exit).
const LOCK = FILE + ".lock";
let held = null;
const unlock = () => { if (held) { fs.rmSync(held, { recursive: true, force: true }); held = null; } };
process.on("exit", unlock);
function lock(dir = LOCK) {
  const end = Date.now() + 10000;
  while (true) {
    try { fs.mkdirSync(dir); held = dir; return; } catch (e) { if (e.code !== "EEXIST") throw e; }
    try { if (Date.now() - fs.statSync(dir).mtimeMs > 30000) { fs.rmSync(dir, { recursive: true, force: true }); continue; } } catch {}
    if (Date.now() > end) die(5, path.basename(dir, ".lock") + " is locked by another ab for over 10s: " + dir + " (remove it if no ab is running)");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}
// soft: return { error } instead of exiting (open/check report it as a problem).
function load(soft) {
  const s = fs.readFileSync(FILE, "utf8");
  const bad = (m) => soft ? { error: "board is corrupt: " + m + " in " + FILE } : die(2, "board is corrupt: " + m + " in " + FILE + "; refusing to read or write it");
  const nA = s.split(A).length - 1, nZ = s.split(Z).length - 1;
  if (nA !== 1 || nZ !== 1) return bad(nA + " BOARD-JSON-START and " + nZ + " BOARD-JSON-END markers (need exactly one each)");
  const i = s.indexOf(A) + A.length, j = s.indexOf(Z);
  if (j < i) return bad("BOARD-JSON-END comes before BOARD-JSON-START");
  if (!/^\s*;?\s*$/.test(s.slice(j + Z.length))) return bad("unexpected text after BOARD-JSON-END");
  try { return { s, i, j, b: JSON.parse(s.slice(i, j)) }; } catch (e) { return bad("board JSON does not parse (" + e.message + ")"); }
}
// Atomic replace: unique temp file in the same directory, fsync, rename over file.
function writeAtomic(file, text) {
  const tmp = file + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
  try {
    const fd = fs.openSync(tmp, "wx");
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
// tsc gives up on a board literal this big (TS2590), so board.ts opts out of type checking; board-file.test.ts checks the data.
const noCheck = (head) => head.startsWith("// @ts-nocheck\n") ? head : "// @ts-nocheck\n" + head;
function save({ s, i, j }, b) {
  b.updated_at = new Date().toISOString();
  writeAtomic(FILE, noCheck(s.slice(0, i)) + "\n" + JSON.stringify(b, null, 2) + "\n" + s.slice(j));
  return b.updated_at;
}
// payroll.ts: the JSON between the PAYROLL markers. Missing file, bad markers or bad JSON: exit 2.
function loadPayroll() {
  const bad = (m) => die(2, "payroll file " + m + ": " + PAYROLL_FILE + "; refusing to read or write it");
  if (!fs.existsSync(PAYROLL_FILE)) bad("not found");
  const s = fs.readFileSync(PAYROLL_FILE, "utf8");
  if (s.split(PA).length !== 2 || s.split(PZ).length !== 2) bad("needs exactly one PAYROLL-JSON-START and one PAYROLL-JSON-END marker");
  const i = s.indexOf(PA) + PA.length, j = s.indexOf(PZ);
  if (j < i) bad("has PAYROLL-JSON-END before PAYROLL-JSON-START");
  let p; try { p = JSON.parse(s.slice(i, j)); } catch (e) { bad("JSON does not parse (" + e.message + ")"); }
  if (!p || typeof p !== "object" || !Array.isArray(p.milestones)) bad("has no milestones array");
  return { s, i, j, p };
}
const COUNTS = ["done", "in_progress", "left", "total"];
// payroll-refresh input -> the new milestones, or an error naming the field. known: the milestones in payroll.ts.
function payrollMilestones(input, known) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "input must be a JSON object {\"updated_at\"?,\"milestones\":[...]}" };
  for (const k of Object.keys(input)) if (!["updated_at", "milestones"].includes(k)) return { error: "unknown key " + k + " (allowed: updated_at, milestones)" };
  if (!Array.isArray(input.milestones) || !input.milestones.length) return { error: "milestones must be a non-empty array" };
  const seen = new Set(), out = [];
  for (const [n, m] of input.milestones.entries()) {
    const at = "milestones[" + n + "]";
    if (!m || typeof m !== "object" || Array.isArray(m)) return { error: at + " must be an object {id, done, in_progress, left, total, key?, title?, url?}" };
    for (const k of Object.keys(m)) if (!["id", "key", "title", "url", ...COUNTS].includes(k)) return { error: at + " has unknown key " + k };
    if (typeof m.id !== "string" || !/^ROWS-\d+$/.test(m.id)) return { error: at + ".id must look like ROWS-1234" };
    const who = at + " (" + m.id + ")";
    if (seen.has(m.id)) return { error: who + " is a duplicate id" };
    seen.add(m.id);
    for (const k of COUNTS) if (!Number.isInteger(m[k]) || m[k] < 0) return { error: who + "." + k + " must be a non-negative integer" };
    if (m.in_progress > m.left) return { error: who + ": in_progress (" + m.in_progress + ") must not exceed left (" + m.left + "); left includes in progress" };
    if (m.done + m.left !== m.total) return { error: who + ": done + left (" + m.done + " + " + m.left + " = " + (m.done + m.left) + ") must equal total (" + m.total + ")" };
    for (const k of ["key", "title", "url"]) if (k in m && (typeof m[k] !== "string" || !m[k].trim())) return { error: who + "." + k + " must be a non-blank string" };
    if ("url" in m && !/^https?:\/\//.test(m.url)) return { error: who + ".url must start with http:// or https://" };
    const old = known.find((x) => x.id === m.id) || {};
    const key = (m.key ?? old.key)?.trim(), title = (m.title ?? old.title)?.trim();
    if (!key || !title) return { error: who + " is new: give its key (like \"M13\") and title" };
    out.push({ key, id: m.id, title, url: m.url ?? old.url ?? LINEAR_ISSUE + m.id, done: m.done, in_progress: m.in_progress, left: m.left, total: m.total });
  }
  return { milestones: out };
}
// Missing file, bad markers or bad JSON: exit 2.
function loadProjectFile(file, marker, key, no) {
  const bad = (m) => no("file " + m + ": " + file + "; refusing to read or write it");
  if (!fs.existsSync(file)) bad("not found");
  const s = fs.readFileSync(file, "utf8");
  const start = marker + "-JSON-START", end = marker + "-JSON-END";
  const a = "/* " + start + " */", z = "/* " + end + " */";
  if (s.split(a).length !== 2 || s.split(z).length !== 2) bad("needs exactly one " + start + " and one " + end + " marker");
  const i = s.indexOf(a) + a.length, j = s.indexOf(z);
  if (j < i) bad("has " + end + " before " + start);
  let data; try { data = JSON.parse(s.slice(i, j)); } catch (e) { bad("JSON does not parse (" + e.message + ")"); }
  if (!data || typeof data !== "object" || !Array.isArray(data[key])) bad("has no " + key + " array");
  return { s, i, j, data };
}
function readProjectInput(cmd, inputFile, no) {
  if (args.length > 1) no("usage: ab " + cmd + " '<json>' | ab " + cmd + " [-] < " + inputFile);
  const raw = args[0] === undefined || args[0] === "-" ? fs.readFileSync(0, "utf8") : args[0];
  try { return JSON.parse(raw); } catch (e) { no("input is not valid JSON (" + e.message + ")"); }
}
function writeProjectFile(file, { s, i, j }, data, escapeMarkers) {
  let json = JSON.stringify(data, null, 2);
  // Preserve literal marker text in issue titles and testing instructions without introducing extra markers.
  if (escapeMarkers) json = json.replace(/\/\* (?:DOCUMENTS(?:-TESTABLE)?|CRM)-JSON-(?:START|END) \*\//g, (marker) => "\\u002f" + marker.slice(1));
  writeAtomic(file, s.slice(0, i) + "\n" + json + "\n" + s.slice(j));
}
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const isIso = (v) => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v));
const ROWS_ID = /^ROWS-\d+$/;
const DOCUMENT_STATUSES = ["backlog", "unstarted", "started", "completed", "canceled"];
function projectUrl(value) {
  if (!/^https?:\/\/[^/\\\s][^\\\s]*$/i.test(value)) return null;
  try { return new URL(value); } catch { return null; }
}
function documentsInput(input, no) {
  const record = (value, name, keys) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) no(name + " must be an object");
    for (const k of Object.keys(value)) if (!keys.includes(k)) no(name + " has unknown key " + k);
  };
  const text = (value, field) => {
    if (typeof value !== "string" || !value.trim()) no(field + " must be a non-blank string");
    return value.trim();
  };
  const issueId = (id, field) => {
    if (typeof id !== "string" || !/^(?:ROWS|SYM)-\d+$/.test(id)) no(field + " must look like ROWS-1234");
    return id;
  };
  record(input, "input", ["updated_at", "parent", "tickets"]);
  if ("updated_at" in input && !isIso(input.updated_at)) no("updated_at must be an ISO 8601 time with a zone, like 2026-11-23T18:35:00Z");
  const updated_at = new Date(input.updated_at ?? Date.now()).toISOString();
  record(input.parent, "parent", ["id", "title", "url"]);
  const id = issueId(input.parent.id, "parent.id"), title = text(input.parent.title, "parent.title");
  let url = LINEAR_ISSUE + id;
  if ("url" in input.parent) {
    url = text(input.parent.url, "parent.url");
    if (!projectUrl(url)) no("parent.url must be a full http or https URL");
  }
  if (!Array.isArray(input.tickets)) no("tickets must be an array");
  const seen = new Set([id]), tickets = [];
  for (const [n, t] of input.tickets.entries()) {
    const at = "tickets[" + n + "]";
    record(t, at, ["id", "title", "status", "status_type", "label"]);
    const id = issueId(t.id, at + ".id");
    if (seen.has(id)) no(at + ".id (" + id + ") is a duplicate id");
    seen.add(id);
    const title = text(t.title, at + ".title"), status = text(t.status, at + ".status");
    if (!DOCUMENT_STATUSES.includes(t.status_type)) no(at + ".status_type must be " + DOCUMENT_STATUSES.join("|"));
    const label = "label" in t ? { label: text(t.label, at + ".label") } : {};
    if (t.status_type !== "canceled") tickets.push({ id, title, url: LINEAR_ISSUE + id, status, status_type: t.status_type, ...label });
  }
  const done = tickets.filter((t) => t.status_type === "completed").length;
  const in_progress = tickets.filter((t) => t.status_type === "started").length;
  const total = tickets.length;
  return { updated_at, parent: { id, title, url }, counts: { done, in_progress, left: total - done, total }, tickets };
}
const ITEM_KEYS = ["title", "where", "how_to_test", "milestone", "ticket", "pr_url", "added_at", "testable_at"];
// where: a page path ("/payroll/123/documents") or a full https URL on payroll-dev.rowstest.com.
function isWhere(w) {
  if (/^\/\S*$/.test(w)) return true;
  try { const u = new URL(w); return u.protocol === "https:" && u.hostname === TESTABLE_HOST && !/\s/.test(w); } catch { return false; }
}
function isDocumentsWhere(w) {
  const u = projectUrl(w);
  return u?.protocol === "https:" && u.hostname.endsWith(".rowstest.com");
}
// Testable input -> { mode, items, remove, updated_at }, or an error naming the field. Strings are stored trimmed.
function testableInput(input, documents) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "input must be a JSON object {\"items\":[...]} or {\"upsert\":[...],\"remove\"?:[...]}" };
  for (const k of Object.keys(input)) if (!["items", "upsert", "remove", "updated_at"].includes(k)) return { error: "unknown key " + k + " (allowed: items, upsert, remove, updated_at)" };
  if ("items" in input && "upsert" in input) return { error: "give items (full replace) or upsert (merge by ticket), not both" };
  if (!("items" in input) && !("upsert" in input)) return { error: "give items (full replace) or upsert (merge by ticket)" };
  const mode = "items" in input ? "replace" : "upsert", key = mode === "replace" ? "items" : "upsert";
  if ("remove" in input && mode !== "upsert") return { error: "remove is only allowed with upsert" };
  if ("updated_at" in input && !isIso(input.updated_at)) return { error: "updated_at must be an ISO 8601 time with a zone, like 2026-11-23T18:35:00Z" };
  if (!Array.isArray(input[key])) return { error: key + " must be an array" };
  const seen = new Set(), items = [];
  for (const [n, x] of input[key].entries()) {
    const at = key + "[" + n + "]";
    if (!x || typeof x !== "object" || Array.isArray(x)) return { error: at + " must be an object {" + ITEM_KEYS.join(", ") + "?}" };
    for (const k of Object.keys(x)) if (!ITEM_KEYS.includes(k)) return { error: at + " has unknown key " + k + " (allowed: " + ITEM_KEYS.join(", ") + ")" };
    if (typeof x.ticket !== "string" || !ROWS_ID.test(x.ticket)) return { error: at + ".ticket must look like ROWS-1234" };
    const who = at + " (" + x.ticket + ")";
    if (seen.has(x.ticket)) return { error: who + " is a duplicate ticket" };
    seen.add(x.ticket);
    for (const k of ["title", "where", "how_to_test", "milestone", "pr_url"]) if (typeof x[k] !== "string" || !x[k].trim()) return { error: who + "." + k + " must be a non-blank string" };
    const it = { title: x.title.trim(), where: x.where.trim(), how_to_test: x.how_to_test.trim(), milestone: x.milestone.trim(), ticket: x.ticket, pr_url: x.pr_url.trim() };
    if (/[\r\n]/.test(it.title)) return { error: who + ".title must be one line" };
    if (documents) {
      if (!isDocumentsWhere(it.where)) return { error: who + ".where must be a full https URL on a .rowstest.com subdomain; bare page paths are not accepted" };
    } else if (!isWhere(it.where)) return { error: who + ".where must be a page path like /payroll/123/documents or a full https URL on " + TESTABLE_HOST };
    if (it.how_to_test.length > 300) return { error: who + ".how_to_test is " + it.how_to_test.length + " chars; keep it to 300 or fewer" };
    if (!ROWS_ID.test(it.milestone)) return { error: who + ".milestone must look like ROWS-1234" };
    if (!/^https:\/\/github\.com\/\S+$/.test(it.pr_url)) return { error: who + ".pr_url must start with https://github.com/" };
    if ("added_at" in x) { if (!isIso(x.added_at)) return { error: who + ".added_at must be an ISO 8601 time with a zone, like 2026-11-23T18:35:00Z" }; it.added_at = new Date(x.added_at).toISOString(); }
    if ("testable_at" in x) { if (!isIso(x.testable_at)) return { error: who + ".testable_at must be an ISO 8601 time with a zone, like 2026-11-23T18:35:00Z" }; it.testable_at = new Date(x.testable_at).toISOString(); }
    items.push(it);
  }
  const remove = input.remove ?? [];
  if (!Array.isArray(remove)) return { error: "remove must be an array of tickets like [\"ROWS-1234\"]" };
  const gone = new Set();
  for (const [n, id] of remove.entries()) {
    if (typeof id !== "string" || !ROWS_ID.test(id)) return { error: "remove[" + n + "] must look like ROWS-1234" };
    if (gone.has(id)) return { error: "remove[" + n + "] (" + id + ") is a duplicate ticket" };
    if (seen.has(id)) return { error: "remove[" + n + "] (" + id + ") is also in upsert" };
    gone.add(id);
  }
  return { mode, items, remove, updated_at: new Date(input.updated_at ?? Date.now()).toISOString() };
}
// todos.ts: the JSON between the TODOS markers. Missing file, bad markers or bad JSON: exit 2 (soft: return { error }).
function loadTodos(soft) {
  const bad = (m) => soft ? { error: "todos file " + m + ": " + TODOS_FILE } : die(2, "todos file " + m + ": " + TODOS_FILE + "; refusing to read or write it");
  if (!fs.existsSync(TODOS_FILE)) return bad("not found");
  const s = fs.readFileSync(TODOS_FILE, "utf8");
  if (s.split(DA).length !== 2 || s.split(DZ).length !== 2) return bad("needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker");
  const i = s.indexOf(DA) + DA.length, j = s.indexOf(DZ);
  if (j < i) return bad("has TODOS-JSON-END before TODOS-JSON-START");
  let t; try { t = JSON.parse(s.slice(i, j)); } catch (e) { return bad("JSON does not parse (" + e.message + ")"); }
  if (!t || typeof t !== "object" || !Array.isArray(t.items)) return bad("has no items array");
  return { s, i, j, t };
}
function saveTodos({ s, i, j }, t) {
  t.updated_at = new Date().toISOString();
  writeAtomic(TODOS_FILE, s.slice(0, i) + "\n" + JSON.stringify(t, null, 2) + "\n" + s.slice(j));
}
// Loads app/src/<name> (TypeScript) through Node's type stripping, without its experimental warning.
async function appModule(name) {
  if (!process.features?.typescript) die(2, "this command loads app/src/" + name + " and needs Node 22.18+ or 23.6+ (type stripping); this is " + process.version);
  const emit = process.emitWarning;
  process.emitWarning = (w, ...a) => (String(w).includes("Type Stripping") ? undefined : emit.call(process, w, ...a));
  return import(pathToFileURL(path.join(APP_SRC, name)).href);
}
const TODO_PRIORITIES = ["urgent", "high", "medium", "low"];
const TODO_ID = /^[a-z0-9][a-z0-9-]{2,80}$/;
const MAX_TEXT = 4000;
// Each returns an error naming the field, or null. Strings are stored trimmed.
function todoNameError(v) {
  if (typeof v !== "string" || !v.trim()) return "name must be a non-blank string";
  if (/[\r\n]/.test(v)) return "name must be one line";
  return v.trim().length > 200 ? "name is " + v.trim().length + " chars; keep it to 200 or fewer" : null;
}
const textError = (k, v) => typeof v !== "string" ? k + " must be a string" : v.trim().length > MAX_TEXT ? k + " is " + v.trim().length + " chars; keep it to " + MAX_TEXT + " or fewer" : null;
// A real calendar date: rolling it through Date.UTC gives the same day back (2026-02-30 and 2026-13-01 do not).
const isDate = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
function dueError(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "due must be {\"date\":\"YYYY-MM-DD\",\"time\"?:\"HH:MM\"}";
  for (const k of Object.keys(v)) if (!["date", "time"].includes(k)) return "due has unknown key " + k + " (allowed: date, time)";
  if (!isDate(v.date)) return "due.date must be a real calendar date written YYYY-MM-DD, like 2026-11-27";
  if ("time" in v && !(typeof v.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time))) return "due.time must be HH:MM (24-hour, Eastern), like 15:00";
  return null;
}
const priorityError = (v) => TODO_PRIORITIES.includes(v) ? null : "priority must be urgent, high, medium or low";
// A subtask's parent: an existing to-do that is not itself a subtask, and not the to-do itself.
function parentError(items, pid, self) {
  if (typeof pid !== "string" || !pid) return "parent_id must be a to-do id";
  const p = items.find((x) => x.id === pid);
  if (!p) return "parent_id " + pid + " is not a to-do";
  if (p.parent_id) return "parent_id " + pid + " is a subtask itself; subtasks go one level deep";
  if (self && pid === self.id) return "a to-do cannot be its own parent";
  if (self && items.some((x) => x.parent_id === self.id)) return self.id + " has subtasks, so it cannot become a subtask (one level deep)";
  return null;
}
// A todo command's JSON input: an object with only the allowed keys (and a non-empty id unless adding), else exit 2.
function todoInput(name, allowed) {
  const no = (m) => die(2, name + ": " + m);
  if (args.length > 1 || (args.length && !args[0].trim().startsWith("{"))) no("usage: ab " + name + " '<json>' | ab " + name + " < input.json");
  let v; try { v = JSON.parse(input()); } catch (e) { no("input is not valid JSON (" + e.message + ")"); }
  if (!v || typeof v !== "object" || Array.isArray(v)) no("input must be a JSON object");
  for (const k of Object.keys(v)) if (!allowed.includes(k)) no("unknown key " + k + " (allowed: " + allowed.join(", ") + ")");
  if (name !== "todo-add" && (typeof v.id !== "string" || !v.id)) no("id is required");
  return { v, no };
}
// The stored to-do for an id under the todos lock; unknown id exit 5.
function findTodo(f, name, id) {
  const t = f.t.items.find((x) => x.id === id);
  return t || die(5, name + ": no to-do " + id);
}
// Stored key order, so todos.ts reads the same whichever command wrote it.
const todoOrder = (t) => Object.fromEntries(["id", "name", "description", "priority", "due", "parent_id", "comments", "created_at", "updated_at", "done_at"].filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "todo";
const log = (o) => fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n");
const tombstones = () => fs.existsSync(TOMB) ? fs.readFileSync(TOMB, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
// The latest tombstone line for id (a clear {id, reason, at, card?} or a restore marker {id, restored, at}), or undefined.
const lastTomb = (id) => tombstones().filter((t) => t.id === id).pop();
// Cleared means the latest line for the id is a clear, not a restore marker.
const isCleared = (id) => { const t = lastTomb(id); return !!t && !t.restored; };
async function served() {
  if (process.env.AB_NO_SERVER) return null;
  try { const r = await fetch(URL_ + "/__ab/board", { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function waitServed(pred, ms = 4000) {
  unlock();                                           // written already; don't block other writers while polling
  if (process.env.AB_NO_SERVER) return true;
  const end = Date.now() + ms;
  while (Date.now() < end) { const b = await served(); if (b && pred(b)) return true; await new Promise((r) => setTimeout(r, 250)); }
  return false;
}
function flag(args, name) { const k = args.indexOf(name); if (k < 0) return undefined; const v = args[k + 1]; args.splice(k, 2); return v; }
const isOpen = (d) => !d.answer;
const PR_KEYS = ["base", "head", "hot", "hot_by", "hot_at"];
// Writes one explicit HOT mark onto a glance PR item: hot:true sets hot, hot:false drops it; hot_by/hot_at always.
const applyMark = (x, m) => { if (m.hot) x.hot = true; else delete x.hot; x.hot_by = m.by; x.hot_at = m.at; };

const [cmd, ...args] = process.argv.slice(2);
// JSON on stdin for a command that takes only stdin. An empty or cut-off pipe (the upstream wrote nothing, or died mid-write)
// exits 2 naming the command and the reason, not a SyntaxError stack from JSON.parse.
function stdinJson(cmd) {
  let raw;
  try { raw = fs.readFileSync(0, "utf8"); } catch (e) { die(2, cmd + ": cannot read stdin (" + e.message + ")"); }
  if (!raw.trim()) die(2, cmd + ": stdin is empty (" + cmd + " reads its JSON on stdin; the file or pipe feeding it wrote nothing)");
  try { return JSON.parse(raw); } catch (e) { die(2, cmd + ": stdin is not valid JSON (" + e.message + "; " + Buffer.byteLength(raw) + " bytes read, the input may be truncated)"); }
}
const input = () => (args[0] && args[0].trim().startsWith("{") ? args[0] : fs.readFileSync(0, "utf8"));

// Shared payload checks. The board's current state is checked only when raising under the lock.
// Law be, NO CARD FOR ADDRESSED FLEET-BOT THREADS (Ethan via Six, Dec 10 2026 8:57 PM ET, "Idk why you needed to ask me this"):
// a card that asks Ethan about review threads on an open PR whose unresolved threads are ALL signed by a fleet bot (first comment
// by zedatrix ending in Cally's or a "(posted by <Bot>, Ethan's ... bot)" signature) is refused: the owning bot resolves the
// addressed ones and merges under the normal gate. Any thread without that signature (Ethan by hand, Yehuda, anyone else) keeps the
// card. Only cards whose text is about threads read the PR; an unreadable PR, a closed PR or more than 100 threads allow the card.
// ab cannot see CI or approvals, so "the card is about threads" stands in for "threads are the only blocker". Mirrors fleet-laws law be.
const THREAD_TALK = /\b(?:(?:review|open|unresolved|addressed)\s+(?:review\s+)?(?:threads?|conversations?)|resolv\w*\s+(?:\w+\s+){0,3}?(?:threads?|conversations?))\b/i;
const CALLY_SIGNATURE = "— Cally, Ethan's QA bot";
const FLEET_SIGNATURE = /\(?\bposted by ([A-Za-z]+), Ethan's [^()\n]{1,40}? bot\)?$/i;
function fleetSigner(body) {
  const text = body.trimEnd();
  if (text.split("\n").pop() === CALLY_SIGNATURE) return "Cally";
  const m = FLEET_SIGNATURE.exec(text);
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
}
function threadGateError(d) {
  if (!THREAD_TALK.test(`${d.title ?? ""} ${d.question ?? ""} ${d.context ?? ""}`)) return null;
  const link = typeof d.link === "string" ? parseLink("link", d.link) : null;
  const ref = bareRef(d.card_ref) ?? (typeof d.card_ref === "string" ? parseLink("card_ref", d.card_ref) : null);
  const pr = link?.kind === "pr" ? link : ref?.kind === "pr" ? { ...ref, repo: ref.repo ?? "rows-backend" } : null;
  if (!pr?.repo) return null;
  let node;
  try {
    if (held) fs.utimesSync(held, new Date(), new Date());
    node = ghRun(["api", "graphql", "-f", "query=query($name:String!,$n:Int!){repository(owner:\"ROWSHR\",name:$name){pullRequest(number:$n){state baseRefName labels(first:50){nodes{name}} reviewThreads(first:100){totalCount nodes{isResolved comments(first:1){nodes{author{login} body}}}}}}}",
      "-f", "name=" + pr.repo, "-F", "n=" + pr.number]).data.repository.pullRequest;
  } catch { return null; }
  const open = (node?.reviewThreads?.nodes ?? []).filter((t) => t && t.isResolved === false);
  if (node?.state !== "OPEN" || !open.length || (node.reviewThreads.totalCount ?? 0) > 100) return null;
  const signers = open.map((t) => {
    const c = t.comments?.nodes?.[0];
    return c?.author?.login?.toLowerCase() === "zedatrix" && typeof c.body === "string" ? fleetSigner(c.body) : null;
  });
  if (!signers.every(Boolean)) return null;
  const labels = (node.labels?.nodes ?? []).map((l) => String(l.name).toLowerCase());
  const owner = node.baseRefName === "payroll" || labels.includes("payroll") ? "Simon" : pr.repo.toLowerCase() === "rows-admin" ? "Leoben" : "Tyrol";
  return `${owner} owns ${pr.repo}#${pr.number}: its ${open.length} unresolved review thread(s) are all signed by ${[...new Set(signers)].sort().join(" and ")}, ` +
    `fleet bots, so this is not Ethan's call. Do not raise a card: ${owner} resolves the threads that are already addressed, fixes any that are not, ` +
    `and merges under the normal gate. Threads Ethan or Yehuda wrote by hand (no bot signature) still need Ethan's words (law be, Ethan via Six, Dec 10 2026 8:57 PM ET)`;
}

function validateRaise(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "input must be a JSON object";
  for (const k of Object.keys(d)) if (!ALLOWED.has(k)) return "unknown field " + k + " (allowed: " + [...ALLOWED].join(", ") + ")";
  const link = typeof d.link === "string" ? parseLink("link", d.link) : null;
  const ref = bareRef(d.card_ref);
  const cardRef = !ref && typeof d.card_ref === "string" ? parseLink("card_ref", d.card_ref) : null;
  const lawError = lawQError(d, link, cardRef);
  if (lawError) return lawError;
  if (d.link) d.link = d.link.trim();
  { const e = linkError(ref, link, cardRef); if (e) return "raise: " + e; }
  if (d.link && !d.card_ref) d.card_ref = d.link;     // the board shows card_ref as the card's evidence link
  if (!CARD_ID.test(d.id || "")) return "id must be lowercase-kebab, 3-81 chars";
  if (!d.question || !d.what_happens_after) return "need question and what_happens_after in plain words";
  if (!Array.isArray(d.options) || !d.options.length) return "need at least one option";
  const ids = d.options.map((o) => o?.id);
  if (d.options.some((o) => !o?.id || !o.label) || new Set(ids).size !== ids.length || ids.includes("custom")) return "options need unique id+label; 'custom' is reserved";
  for (const k of ["multiSelect", "allowCustom"]) if (k in d && typeof d[k] !== "boolean") return k + " must be true or false";
  if ("details" in d) { const e = detailsError(d.details); if (e) return e; }
  if ("priority" in d && !isPriority(d.priority)) return "priority must be high, medium or low";
  if (typeof d.blocking !== "boolean") return "blocking is required: true only if a named open PR, merge or task cannot move until this is answered, and then blocks names it; else false";
  if (d.blocking && "priority" in d && d.priority !== "high") return "blocking cards are always high priority: drop priority or pass \"high\" (got \"" + d.priority + "\")";
  if (d.blocking && (!hasBlocks(d) || d.blocks.trim().length > 200)) return "blocking:true needs \"blocks\" (1 to 200 chars) naming the work it blocks: " + BLOCKS_RULE;
  if (!d.blocking && "blocks" in d) return "blocks is only for blocking:true cards: " + BLOCKS_RULE;
  if (d.blocking) { d.priority = "high"; d.blocks = d.blocks.trim(); }
  const problems = storedProblems(d);
  if (problems.length) return problems.join("\nab: ");
  if (!Array.isArray(d.checked_against) || !d.checked_against.length || d.checked_against.length > 30 ||
      d.checked_against.some((item) => typeof item !== "string" || !item.trim())) {
    return "checked_against must be an array of 1 to 30 non-blank strings naming what you checked";
  }
  d.context = d.context.trim();
  d.title = d.title.trim();
  return null;
}

if (cmd === "raise" || cmd === "lint-card") {
  let d, error;
  try { d = JSON.parse(input()); } catch { error = "input must be valid JSON"; }
  error ??= validateRaise(d);
  const law = error?.startsWith(LAW_Q) ? "q" : null;
  if (cmd === "lint-card") {
    fs.writeSync(1, JSON.stringify(error ? { ok: false, ...(law ? { law } : {}), error } : { ok: true }) + "\n");
    process.exit(error ? 2 : 0);
  }
  // Every raise refusal goes to the log before it exits (BD-12: refusals were stderr only).
  const refuse = (code, msg, covered_by = []) => {
    log({ op: "refuse", id: typeof d?.id === "string" ? d.id : null, exit: code, msg, covered_by });
    die(code, msg);
  };
  if (error) refuse(2, (law ? "raise: " : "") + error);
  lock();
  if (isCleared(d.id)) refuse(4, "refusing: " + d.id + " was cleared before; use a new id only for a genuinely new decision");
  const f = load();
  const k = f.b.decisions.findIndex((x) => x.id === d.id);
  if (k >= 0 && f.b.decisions[k].answer) refuse(4, "refusing: " + d.id + " is already answered; never restore an answered decision");
  if ("supersedes" in d) {
    const id = d.supersedes;
    if (typeof id !== "string" || !CARD_ID.test(id) || id === d.id) {
      refuse(4, "refusing: supersedes must be a different lowercase-kebab card id, 3-81 chars");
    }
    const prior = f.b.decisions.find((other) => other.id === id);
    if (!prior) refuse(4, `refusing: supersedes ${id} is not a card on the board`);
    if (prior.answer?.answer !== "custom") refuse(4, `refusing: supersedes ${id} was not answered with a custom correction`);
    if (!cardsRelated(d, prior)) refuse(4, `refusing: supersedes ${id} is unrelated to this card`);
  }
  let covered;
  try { covered = raiseDuplicates(d, f.b.decisions); }
  catch (e) {
    if (e.retryAt !== undefined) refuse(6, `raise: ${e.message}, retry after ${e.retryAt ? etTime(e.retryAt) + " ET" : "a few minutes"}`);
    refuse(3, "raise: could not read PR state: " + e.message);
  }
  const fleetThreads = threadGateError(d);
  if (fleetThreads) refuse(4, "refusing: " + d.id + " asks about threads a fleet bot owns: law be, NO CARD FOR ADDRESSED FLEET-BOT THREADS\nab:   " + fleetThreads);
  const dup = (c) => `duplicate of ${c.kind} ${c.ref} (${c.rule})`.replace(/[\r\n]+/g, " ");
  if (covered.length) refuse(4, `refusing: ${d.id} is a ${covered.map(dup).join("\nab:   ")}`, covered);
  d.card_ref = d.card_ref ?? null;
  // A re-raise without priority keeps the stored one; a new card without it stays without it (medium). Blocking set it above.
  if (!("priority" in d) && k >= 0 && "priority" in f.b.decisions[k]) d.priority = f.b.decisions[k].priority;
  if ("diagram" in d) {
    const diagram = d.diagram?.trim();
    if (diagram) d.diagram = diagram;
    else delete d.diagram;
  } else if (k >= 0 && "diagram" in f.b.decisions[k]) {
    d.diagram = f.b.decisions[k].diagram;
  }
  // created_at and updated_at go last, side by side. New: updated_at = created_at. Re-raise: updated_at = now,
  // and the stored created_at wins over a passed one (a passed one only fills a card that has none).
  const created = (k >= 0 && f.b.decisions[k].created_at) || d.created_at || (k >= 0 ? undefined : new Date().toISOString());
  delete d.created_at;
  if (created) d.created_at = created;
  d.updated_at = k >= 0 ? new Date().toISOString() : created;
  // title goes first after id.
  const { id, title, ...rest } = d;
  const stored = { id, title, ...rest };
  k >= 0 ? (f.b.decisions[k] = stored) : f.b.decisions.push(stored);
  save(f, f.b);
  const live = await waitServed((b) => b.decisions.some((x) => x.id === d.id && !x.answer && x.question === d.question));
  log({ op: "raise", id: d.id, live });
  if (!live) die(3, "written to board.ts but the live board at " + URL_ + " does not serve it. Is the dev server running (cd ~/action-board && ./start.sh)? Do NOT send the chat card until this passes.");
  console.log(JSON.stringify({ ok: true, board: "live", card: {
    title, context: d.context, question: d.question, ...(d.details ? { details: detailsText(d.details) } : {}), what_happens_after: d.what_happens_after,
    options: d.options.map((o) => o.label), multiSelect: !!d.multiSelect, allowCustom: d.allowCustom !== false,
    link: d.link ?? d.card_ref, decision_id: d.id, priority: priorityOf(d), blocking: d.blocking, blocks: d.blocks ?? null,
    supersedes: d.supersedes,
    footer: "Also on your Action Board: http://grok.board:8085 (" + d.id + ")" } }, null, 2));
} else if (cmd === "answer") {
  const by = flag(args, "--by"), at = flag(args, "--at") || new Date().toISOString(), custom = flag(args, "--custom");
  const id = args[0];
  if (!id || !["chat", "app"].includes(by)) die(2, "usage: ab answer <id> <opt[,opt]>|--custom text --by chat|app [--at ISO]");
  lock(); const f = load(); const d = f.b.decisions.find((x) => x.id === id);
  if (!d) die(5, "no decision " + id + " on the board");
  if (d.answer) { console.log(JSON.stringify({ ok: true, status: "already-answered", answer: d.answer })); process.exit(0); }
  let a;
  if (custom !== undefined) { const t = custom.trim(); if (!t) die(2, "blank custom text"); a = { answer: "custom", answer_label: t, answered_by: by, answered_at: at, custom_text: t }; }
  else {
    const pick = (args[1] || "").split(",").filter(Boolean); if (!pick.length) die(2, "need an option id");
    for (const x of pick) if (!d.options.some((o) => o.id === x)) die(2, "unknown option " + x);
    if (pick.length > 1 && !d.multiSelect) die(2, id + " is single-select");
    const p = d.options.filter((o) => pick.includes(o.id));
    a = d.multiSelect ? { answer: p.map((o) => o.id), answer_label: p.map((o) => o.label), answered_by: by, answered_at: at } : { answer: p[0].id, answer_label: p[0].label, answered_by: by, answered_at: at };
  }
  d.updated_at = new Date().toISOString(); d.answer = a; save(f, f.b);
  const live = await waitServed((b) => b.decisions.some((x) => x.id === id && x.answer));
  log({ op: "answer", id, by, live });
  console.log(JSON.stringify({ ok: true, status: "answered", live, answer: a }));
} else if (cmd === "clear") {
  const reason = flag(args, "--reason"); const id = args[0];
  if (!id || !reason) die(2, "usage: ab clear <id> --reason \"why\"");
  lock(); const f = load(); const card = f.b.decisions.find((x) => x.id === id);
  if (!card) die(5, "no decision " + id);
  f.b.decisions = f.b.decisions.filter((x) => x.id !== id);
  save(f, f.b);
  // The tombstone keeps the removed card as it was, so ab restore can bring it back.
  fs.appendFileSync(TOMB, JSON.stringify({ id, reason, at: new Date().toISOString(), card }) + "\n");
  log({ op: "clear", id });
  console.log(JSON.stringify({ ok: true, status: "cleared", id }));
} else if (cmd === "restore") {
  const id = args[0];
  if (!id || args.length !== 1) die(2, "usage: ab restore <id>");
  lock(); const f = load();
  if (f.b.decisions.some((x) => x.id === id)) die(4, id + " is already on the board");
  const t = lastTomb(id);
  if (!t || t.restored) die(5, "nothing to restore for " + id);
  if (!t.card || typeof t.card !== "object") die(4, id + " was cleared without a saved card; it cannot be restored");
  // Back at the end and open again; every other field (priority, created_at, updated_at) as it was saved.
  const { answer, ...card } = t.card;
  f.b.decisions.push(card); save(f, f.b);
  fs.appendFileSync(TOMB, JSON.stringify({ id, restored: true, at: new Date().toISOString() }) + "\n");
  await waitServed((b) => b.decisions.some((x) => x.id === id));
  log({ op: "restore", id });
  console.log(JSON.stringify({ ok: true, status: "restored", id }));
} else if (cmd === "priority") {
  const [id, level] = args;
  if (!id || !isPriority(level) || args.length !== 2) die(2, "usage: ab priority <id> <high|medium|low>");
  lock(); const f = load(); const d = f.b.decisions.find((x) => x.id === id);
  if (!d) die(5, "no decision " + id + " on the board");
  if (d.answer) die(4, id + " is already answered");
  if (d.blocking === true && level !== "high") die(2, id + " is a blocking card; blocking cards stay high");
  const was = priorityOf(d);
  // Only this card's priority changes; its updated_at stays (save() moves the board's own updated_at).
  d.priority = level; save(f, f.b);
  const live = await waitServed((b) => b.decisions.some((x) => x.id === id && x.priority === level));
  log({ op: "priority", id, priority: level });
  console.log(JSON.stringify({ ok: true, id, priority: level, was, live }));
} else if (cmd === "glance") {
  const g = stdinJson("glance");
  for (const k of ["waiting", "tickets"]) if (!Array.isArray(g[k])) die(2, "glance." + k + " must be an array");
  if ("parked" in g && !Array.isArray(g.parked)) die(2, "glance.parked must be an array");
  if (g.parked?.length) die(2, "glance.parked is retired: raise those as decisions with \"ab raise\" instead");
  // others: someone else's PR involving Ethan. Missing means []; each item is {title, author, who, link} plus the PR fields.
  const others = g.others ?? [];
  if (!Array.isArray(others)) die(2, "glance.others must be an array");
  const OTHER_KEYS = ["title", "author", "who", "link"];
  // base, head and hot are optional on every PR item (waiting and others).
  const prFields = (o, at) => {
    for (const k of ["base", "head"]) if (k in o && (typeof o[k] !== "string" || !o[k].trim())) die(2, at + "." + k + " must be a non-blank string (a branch name)");
    if ("hot" in o && typeof o.hot !== "boolean") die(2, at + ".hot must be true or false");
    for (const k of ["hot_by", "hot_at"]) if (k in o && (typeof o[k] !== "string" || !o[k].trim())) die(2, at + "." + k + " must be a non-blank string");
  };
  others.forEach((o, n) => {
    const at = "glance.others[" + n + "]";
    if (!o || typeof o !== "object" || Array.isArray(o)) die(2, at + " must be an object {title, author, who, link}");
    for (const k of Object.keys(o)) if (![...OTHER_KEYS, ...PR_KEYS].includes(k)) die(2, at + " has unknown key " + k);
    for (const k of OTHER_KEYS) if (typeof o[k] !== "string" || !o[k].trim()) die(2, at + "." + k + " must be a non-blank string");
    if (!/^https?:\/\//.test(o.link)) die(2, at + ".link must start with http:// or https://");
    prFields(o, at);
  });
  g.waiting.forEach((w, n) => { if (w && typeof w === "object") prFields(w, "glance.waiting[" + n + "]"); });
  lock(); const f = load();
  // A routine refresh must not wipe hot markers: an item without a hot key keeps hot:true if its link was hot.
  const hotLinks = new Set([...(f.b.glance?.waiting ?? []), ...(f.b.glance?.others ?? [])].filter((x) => x?.hot === true && x.link).map((x) => x.link));
  // The hot map (ab hot / ab unhot) wins over both: an explicit unhot sticks against a glance that re-hots the PR,
  // an explicit hot against one that leaves it out.
  const marks = f.b.hot && typeof f.b.hot === "object" ? f.b.hot : {};
  for (const x of [...g.waiting, ...others]) {
    if (!x || typeof x !== "object") continue;
    const m = Object.hasOwn(marks, prKey(x.link) ?? "") ? marks[prKey(x.link)] : null;
    if (m) applyMark(x, m);
    else if (!("hot" in x) && hotLinks.has(x.link)) x.hot = true;
  }
  f.b.glance = { waiting: g.waiting, tickets: g.tickets, others };
  const u = save(f, f.b); const live = await waitServed((b) => b.updated_at === u);
  log({ op: "glance", live });
  console.log(JSON.stringify({ ok: true, live, counts: { waiting: g.waiting.length, tickets: g.tickets.length, others: others.length } }));
} else if (cmd === "hot" || cmd === "unhot") {
  const usage = "usage: ab " + cmd + " <pr-url> [--by name]";
  const hasBy = args.includes("--by"), by = hasBy ? flag(args, "--by") : "cli";
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(by ?? "")) die(2, cmd + ": --by must be 1 to 32 letters, digits, _ or -");
  if (args.length !== 1) die(2, usage);
  const c = canonicalPr(args[0]);
  if (!c) die(2, usage + " (" + GH_FORM + ")");
  if (c.error) die(2, cmd + ": " + c.error);
  const url = c.url, hot = cmd === "hot";
  lock(); const f = load();
  // Glance PRs with that link (canonical match), waiting (Ethan's PRs) first, then others; the first is reported.
  const hits = ["waiting", "others"].flatMap((k) => (f.b.glance?.[k] ?? []).filter((x) => x && typeof x === "object" && prKey(x.link) === url).map((item) => ({ k, item })));
  const section = hits[0]?.k ?? null, item = hits[0]?.item ?? null;
  const prev = f.b.hot?.[url];
  if (prev && prev.hot === hot) {
    const live = await waitServed((b) => b.hot?.[url]?.hot === hot);
    console.log(JSON.stringify({ ok: true, live, section, item, mark: prev, status: "unchanged" }));
    process.exit(0);
  }
  const mark = { hot, by, at: new Date().toISOString() };
  f.b.hot = { ...(f.b.hot && typeof f.b.hot === "object" ? f.b.hot : {}), [url]: mark };
  for (const h of hits) applyMark(h.item, mark);
  const u = save(f, f.b);
  // The event log only after board.ts is written; a failed append warns but never undoes the write.
  try {
    fs.mkdirSync(path.dirname(EVENTS_FILE), { recursive: true });
    fs.appendFileSync(EVENTS_FILE, JSON.stringify({ at: mark.at, kind: cmd, url, by }) + "\n");
  } catch (e) { console.error("ab: warning: " + cmd + " written to board.ts but not to the event log " + EVENTS_FILE + ": " + e.message); }
  const live = await waitServed((b) => b.updated_at === u);
  log({ op: cmd, link: url, section, live });
  console.log(JSON.stringify({ ok: true, live, section, item, mark, status: "changed" }));
} else if (cmd === "open" || cmd === "check") {
  const chatArg = flag(args, "--chat");
  if (!Number.isInteger(MAX_HIGH) || MAX_HIGH < 1) die(2, "AB_MAX_HIGH must be a positive integer");
  const f = load(true);
  if (f.error) { console.log(JSON.stringify({ ok: false, open_on_board: null, served_open: null, counts: null, priority_open: null, open_priority: null, problems: [f.error] }, null, 2)); process.exit(1); }
  // Glance list sizes in the file; a missing list (older files have no others) counts 0.
  const counts = Object.fromEntries(["waiting", "tickets", "others"].map((k) => [k, Array.isArray(f.b.glance?.[k]) ? f.b.glance[k].length : 0]));
  const fileB = f.b; const srv = await served();
  const fileOpen = fileB.decisions.filter(isOpen).map((d) => d.id);
  // Over open decisions only; a missing priority counts as medium.
  const openPriority = fileB.decisions.filter(isOpen).map((d) => ({ id: d.id, priority: priorityOf(d), blocking: blockingOf(d), blocks: hasBlocks(d) ? d.blocks : null }));
  const priorityOpen = Object.fromEntries(PRIORITIES.map((p) => [p, openPriority.filter((x) => x.priority === p).length]));
  const srvOpen = srv ? srv.decisions.filter(isOpen).map((d) => d.id) : null;
  const problems = fileB.decisions.filter(isOpen).flatMap((d) => [blockingError(d), blocksError(d)]).filter(Boolean);
  if (priorityOpen.high > MAX_HIGH) problems.push(priorityOpen.high + " open cards are high (limit " + MAX_HIGH + "): a flood of high cards hides the real blockers");
  // The to-do list: a todos.ts that is there but does not load (missing markers, bad JSON) is a problem.
  if (fs.existsSync(TODOS_FILE)) { const td = loadTodos(true); if (td.error) problems.push(td.error); }
  if (!process.env.AB_NO_SERVER) {
    if (!srv) problems.push("live board not reachable at " + URL_ + " (dev server down?)");
    else if (srv.updated_at !== fileB.updated_at) problems.push("served board is stale: file " + fileB.updated_at + " vs served " + srv.updated_at);
  }
  let missing = [], boardOnly = [];
  if (chatArg !== undefined) {
    const chat = chatArg.split(",").map((s) => s.trim()).filter(Boolean);
    missing = chat.filter((id) => !fileOpen.includes(id));
    boardOnly = fileOpen.filter((id) => !chat.includes(id));
    const answered = new Set(fileB.decisions.filter((d) => d.answer).map((d) => d.id));
    for (const id of missing) problems.push(answered.has(id) ? "chat card " + id + " is answered on the board: clear the chat card" : "chat card " + id + " is NOT on the board: run ab raise for it");
    for (const id of boardOnly) problems.push("board decision " + id + " has no open chat card: card it from `ab raise` output, or ab clear it");
  }
  console.log(JSON.stringify({ ok: problems.length === 0, open_on_board: fileOpen, served_open: srvOpen, counts, priority_open: priorityOpen, open_priority: openPriority, problems }, null, 2));
  if (cmd === "check" && problems.length) process.exit(1);
} else if (cmd === "lint") {
  const open = load().b.decisions.filter(isOpen);
  const failing = open.map((d) => ({ id: d.id, problems: [...storedProblems(d), blockingError(d), blocksError(d)].filter(Boolean) })).filter((x) => x.problems.length);
  const stale = [], unknown = [];
  for (const d of open) {
    try {
      const covered_by = staleCards(d);
      if (covered_by.length) stale.push({ id: d.id, covered_by });
    } catch (e) { unknown.push({ id: d.id, error: e.message }); }
  }
  const ok = !failing.length && !stale.length;
  fs.writeSync(1, JSON.stringify({ ok, failing, stale, unknown }, null, 2) + "\n");
  if (!ok) process.exit(1);
} else if (cmd === "backfill-stamps") {
  const dry = args[0] === "--dry-run";
  if (args.length > (dry ? 1 : 0)) die(2, "usage: ab backfill-stamps [--dry-run]");
  lock(); const f = load();
  // Log lines per id, in file order; unparseable lines and lines without an id or a valid time are skipped.
  const hist = new Map();
  for (const l of fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n") : []) {
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (!o || typeof o.id !== "string" || typeof o.at !== "string" || Number.isNaN(Date.parse(o.at))) continue;
    if (!hist.has(o.id)) hist.set(o.id, []);
    hist.get(o.id).push(o);
  }
  const stamped = [], blank = [], noHistory = [];
  for (const d of f.b.decisions) {
    const lines = hist.get(d.id) || [];
    if (!lines.length) noHistory.push(d.id);
    // A raise is logged ~300ms after its board write, so the first raise is the creation; later raises and answers are updates.
    const ops = lines.filter((o) => o.op === "raise" || o.op === "answer");
    const first = ops.findIndex((o) => o.op === "raise");
    const later = first >= 0 ? ops.slice(first + 1) : ops;
    let changed = false;
    if (!(typeof d.created_at === "string" && d.created_at.trim()) && first >= 0) { d.created_at = ops[first].at; changed = true; }
    if (!d.updated_at) {
      const u = later.length ? later[later.length - 1].at : first >= 0 && d.created_at ? d.created_at : undefined;
      if (u) { d.updated_at = u; changed = true; }
    }
    if (changed) stamped.push(d.id);
    if (!d.created_at && !d.updated_at) blank.push(d.id);
  }
  const wrote = !dry && stamped.length > 0;
  if (wrote) { save(f, f.b); log({ op: "backfill-stamps", count: stamped.length }); }
  const total = f.b.decisions.length, unchanged = total - stamped.length;
  console.log(JSON.stringify({ ok: true, dry_run: dry, wrote, stamped, blank, no_history: noHistory, unchanged,
    counts: { stamped: stamped.length, blank: blank.length, no_history: noHistory.length, unchanged, total } }, null, 2));
} else if (cmd === "backfill-titles") {
  const map = stdinJson("backfill-titles");
  if (!map || typeof map !== "object" || Array.isArray(map)) die(2, "backfill-titles reads {\"<decision id>\":\"<title>\"} on stdin");
  const bad = Object.entries(map).map(([id, t]) => { const e = titleError(t); return e && id + ": " + e; }).filter(Boolean);
  if (bad.length) die(2, bad.join("\nab: "));
  lock(); const f = load();
  const set = [], unknown = [], skippedAnswered = [], skippedHasTitle = [];
  const hasTitle = (d) => typeof d.title === "string" && !!d.title.trim();
  for (const [id, t] of Object.entries(map)) {
    const k = f.b.decisions.findIndex((x) => x.id === id), d = f.b.decisions[k];
    if (!d) unknown.push(id);
    else if (d.answer) skippedAnswered.push(id);
    else if (hasTitle(d)) skippedHasTitle.push(id);
    else { const { id: _i, title: _t, ...rest } = d; f.b.decisions[k] = { id, title: t.trim(), ...rest }; set.push(id); }
  }
  // Card stamps stay as they were; save() moves only the board's own updated_at.
  const wrote = set.length > 0;
  if (wrote) { save(f, f.b); log({ op: "backfill-titles", count: set.length }); }
  const stillMissing = f.b.decisions.filter((d) => isOpen(d) && !hasTitle(d)).map((d) => d.id);
  console.log(JSON.stringify({ ok: true, wrote, set, unknown, skipped_answered: skippedAnswered, skipped_has_title: skippedHasTitle, still_missing: stillMissing }, null, 2));
} else if (cmd === "payroll-refresh") {
  if (args.length > 1) die(2, "payroll-refresh: usage: ab payroll-refresh '<json>' | ab payroll-refresh [-] < payroll.json");
  const raw = args[0] === undefined || args[0] === "-" ? fs.readFileSync(0, "utf8") : args[0];
  let input; try { input = JSON.parse(raw); } catch (e) { die(2, "payroll-refresh: input is not valid JSON (" + e.message + ")"); }
  let updated = new Date().toISOString();
  if (input && typeof input === "object" && "updated_at" in input) {
    const u = input.updated_at;
    if (typeof u !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(u) || Number.isNaN(Date.parse(u))) die(2, "payroll-refresh: updated_at must be an ISO 8601 time with a zone, like 2026-11-23T18:35:00Z");
    updated = new Date(u).toISOString();
  }
  lock(PAYROLL_FILE + ".lock");
  const f = loadPayroll();
  const r = payrollMilestones(input, f.p.milestones);
  if (r.error) die(2, "payroll-refresh: " + r.error);
  const p = { updated_at: updated, parent: f.p.parent, milestones: r.milestones };
  writeAtomic(PAYROLL_FILE, f.s.slice(0, f.i) + "\n" + JSON.stringify(p, null, 2) + "\n" + f.s.slice(f.j));
  unlock();
  const totals = Object.fromEntries(COUNTS.map((k) => [k, r.milestones.reduce((n, m) => n + m[k], 0)]));
  log({ op: "payroll-refresh", milestones: r.milestones.length });
  console.log(JSON.stringify({ ok: true, milestones: r.milestones.length, totals, updated_at: updated }));
} else if (cmd === "documents-refresh" || cmd === "crm-refresh") {
  const crm = cmd === "crm-refresh";
  const file = crm ? CRM_FILE : DOCUMENTS_FILE;
  const no = (m) => die(2, cmd + ": " + m);
  const data = documentsInput(readProjectInput(cmd, crm ? "crm.json" : "documents.json", no), no);
  if (!fs.existsSync(file)) no("file not found: " + file + "; refusing to read or write it");
  lock(file + ".lock");
  const f = loadProjectFile(file, crm ? "CRM" : "DOCUMENTS", "tickets", no);
  writeProjectFile(file, f, data, true);
  unlock();
  log({ op: cmd, tickets: data.tickets.length });
  console.log(JSON.stringify({ ok: true, tickets: data.tickets.length, counts: data.counts, updated_at: data.updated_at }));
} else if (cmd === "payroll-testable" || cmd === "documents-testable") {
  const documents = cmd === "documents-testable";
  const file = documents ? DOCUMENTS_TESTABLE_FILE : TESTABLE_FILE;
  const no = (m) => die(2, cmd + ": " + m);
  const r = testableInput(readProjectInput(cmd, "testable.json", no), documents);
  if (r.error) no(r.error);
  if (documents && !fs.existsSync(file)) no("file not found: " + file + "; refusing to read or write it");
  lock(file + ".lock");
  const f = loadProjectFile(file, documents ? "DOCUMENTS-TESTABLE" : "TESTABLE", "items", no);
  const stored = new Map(f.data.items.map((x) => [x.ticket, x]));
  for (const id of r.remove) if (!stored.has(id)) no("remove: " + id + " is not in the list");
  // added_at: given, else the stored one for a known ticket, else now.
  const withAdded = (x) => ({
    ...x,
    added_at: x.added_at ?? stored.get(x.ticket)?.added_at ?? new Date().toISOString(),
    testable_at: stored.get(x.ticket)?.testable_at ?? x.testable_at ?? new Date().toISOString(),
  });
  let items;
  if (r.mode === "replace") items = r.items.map(withAdded);
  else {
    const up = new Map(r.items.map((x) => [x.ticket, withAdded(x)]));
    // Known tickets are replaced in place, new ones go at the end, removed ones are dropped.
    items = f.data.items.filter((x) => !r.remove.includes(x.ticket)).map((x) => up.get(x.ticket) ?? x);
    for (const x of up.values()) if (!stored.has(x.ticket)) items.push(x);
  }
  // Counted against the stored list: added = new tickets, updated = given tickets that were stored, removed = dropped.
  const added = r.items.filter((x) => !stored.has(x.ticket)).length;
  const updated = r.items.length - added;
  const removed = r.mode === "replace" ? [...stored.keys()].filter((id) => !r.items.some((x) => x.ticket === id)).length : r.remove.length;
  const t = { updated_at: r.updated_at, items };
  writeProjectFile(file, f, t, documents);
  unlock();
  log({ op: cmd, mode: r.mode, items: items.length });
  console.log(JSON.stringify({ ok: true, mode: r.mode, items: items.length, added, updated, removed, updated_at: r.updated_at }));
} else if (cmd === "payroll-path") {
  const no = (m) => die(2, cmd + ": " + m);
  const input = readProjectInput(cmd, "path.json", (m) => no(m.startsWith("input is not valid JSON") ? "input is not valid JSON" : m));
  if (!input || typeof input !== "object") no("input must be a JSON object or array");
  const rows = Array.isArray(input) ? input : input.rows;
  if (!Array.isArray(input) && Object.keys(input).some((key) => key !== "rows")) no("unknown input key (allowed: rows)");
  if (!Array.isArray(rows) || rows.length > 40) no("rows must be an array of at most 40 rows");
  const limits = { key: 60, name: 140, state: 80, why_blocks: 400 };
  const orders = new Set(), urls = new Set();
  for (const [i, row] of rows.entries()) {
    const at = `rows[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) no(at + " must be an object");
    if (Object.keys(row).some((key) => !["order", "url", "depends_on"].includes(key) && !Object.hasOwn(limits, key))) no(at + " has an unknown key");
    if (!Number.isSafeInteger(row.order) || row.order < 1) no(at + ".order must be a positive integer");
    if (orders.has(row.order)) no(at + ".order is a duplicate");
    orders.add(row.order);
    const dependencies = row.depends_on;
    if (!Array.isArray(dependencies) || dependencies.length > 40 || dependencies.some((step) => !Number.isSafeInteger(step) || step < 1)) {
      no(at + ".depends_on must be an array of at most 40 positive integers");
    }
    if (new Set(dependencies).size !== dependencies.length) no(at + ".depends_on contains duplicate steps");
    if (dependencies.includes(row.order)) no(at + ".depends_on cannot include its own order");
    const pr = parseHotfixPin(row.url);
    const canonical = pr && pr.url.toLowerCase();
    if (!(canonical && canonical === row.url.toLowerCase()) && !linearIssueId(row.url)) no(at + ".url must be a GitHub PR or Linear issue URL");
    const url = canonical || row.url;
    if (urls.has(url)) no(at + ".url is a duplicate");
    urls.add(url);
    for (const [key, max] of Object.entries(limits)) {
      const value = row[key];
      if (typeof value !== "string" || value.length > max) no(at + "." + key + " must be a string of at most " + max + " characters");
      if ((key === "key" || key === "name") && !value.trim()) no(at + "." + key + " must be non-blank");
    }
  }
  rows.sort((a, b) => a.order - b.order);
  lock(PATH_FILE + ".lock");
  const updated_at = new Date().toISOString();
  writeAtomic(PATH_FILE, JSON.stringify({ updated_at, rows }, null, 2) + "\n");
  unlock();
  log({ op: cmd, rows: rows.length });
  console.log(JSON.stringify({ ok: true, rows: rows.length, updated_at }));
} else if (cmd === "todo-add") {
  const { v, no } = todoInput(cmd, ["id", "name", "description", "priority", "due", "parent_id", "quick"]);
  if (!("name" in v) && !("quick" in v)) no("give name or quick, like {\"quick\":\"call the vendor p1\"}");
  // quick goes through the Board's own parser; explicit fields win over what it finds.
  let q = {};
  if ("quick" in v) {
    if (typeof v.quick !== "string" || !v.quick.trim()) no("quick must be a non-blank string");
    q = (await appModule("quickadd.ts")).parseQuickAdd(v.quick);
    if (!("name" in v) && !q.name) no("quick add needs a name besides the priority, like \"call the vendor p1\"");
  }
  const name = v.name ?? q.name, priority = v.priority ?? q.priority ?? "medium", due = v.due;
  const e = todoNameError(name) || ("description" in v ? textError("description", v.description) : null) || priorityError(priority) || (due === undefined ? null : dueError(due));
  if (e) no(e);
  if ("id" in v && (typeof v.id !== "string" || !TODO_ID.test(v.id))) no("id must be lowercase kebab, 3-81 chars");
  lock(TODOS_FILE + ".lock"); const f = loadTodos();
  const items = f.t.items;
  if ("parent_id" in v) { const pe = parentError(items, v.parent_id); if (pe) no(pe); }
  const taken = new Set(items.map((x) => x.id));
  if ("id" in v && taken.has(v.id)) no("id " + v.id + " is already a to-do");
  let id = v.id;
  while (!id || taken.has(id)) id = slugify(name.trim()) + "-" + randomBytes(3).toString("hex");
  const now = new Date().toISOString();
  const todo = todoOrder({ id, name: name.trim(), description: v.description?.trim() || undefined, priority, due, parent_id: v.parent_id, comments: [], created_at: now, updated_at: now });
  items.push(todo); saveTodos(f, f.t); unlock();
  log({ op: cmd, id });
  console.log(JSON.stringify({ ok: true, todo }));
} else if (cmd === "todo-update") {
  const { v, no } = todoInput(cmd, ["id", "name", "description", "priority", "due", "parent_id"]);
  if (Object.keys(v).length < 2) no("give at least one of name, description, priority, due, parent_id to change");
  const e = ("name" in v ? todoNameError(v.name) : null) || ("description" in v && v.description !== null ? textError("description", v.description) : null)
    || ("priority" in v ? priorityError(v.priority) : null) || ("due" in v && v.due !== null ? dueError(v.due) : null);
  if (e) no(e);
  lock(TODOS_FILE + ".lock"); const f = loadTodos();
  const k = f.t.items.findIndex((x) => x.id === v.id), t = findTodo(f, cmd, v.id);
  if ("parent_id" in v && v.parent_id !== null) { const pe = parentError(f.t.items, v.parent_id, t); if (pe) no(pe); }
  // null (or a blank description) clears a field.
  const next = { ...t, updated_at: new Date().toISOString() };
  if ("name" in v) next.name = v.name.trim();
  if ("description" in v) next.description = v.description?.trim() || undefined;
  if ("priority" in v) next.priority = v.priority;
  if ("due" in v) next.due = v.due ?? undefined;
  if ("parent_id" in v) next.parent_id = v.parent_id ?? undefined;
  f.t.items[k] = todoOrder(next); saveTodos(f, f.t); unlock();
  log({ op: cmd, id: v.id, fields: Object.keys(v).filter((x) => x !== "id") });
  console.log(JSON.stringify({ ok: true, todo: f.t.items[k] }));
} else if (cmd === "todo-comment") {
  const authorFlag = flag(args, "--author");
  const { v, no } = todoInput(cmd, ["id", "text", "author"]);
  if (authorFlag !== undefined) { if ("author" in v) no("give the author once: --author or \"author\", not both"); v.author = authorFlag; }
  if (typeof v.text !== "string" || !v.text.trim()) no("text must be a non-blank string");
  const te = textError("text", v.text); if (te) no(te);
  if ("author" in v && (typeof v.author !== "string" || !v.author.trim() || v.author.trim().length > 100)) no("author must be a non-blank string of at most 100 chars");
  lock(TODOS_FILE + ".lock"); const f = loadTodos();
  const t = findTodo(f, cmd, v.id);
  const now = new Date().toISOString();
  const comment = { id: "c-" + randomBytes(4).toString("hex"), text: v.text.trim(), author: v.author?.trim() ?? "bot", at: now };
  t.comments = [...(Array.isArray(t.comments) ? t.comments : []), comment]; t.updated_at = now;
  saveTodos(f, f.t); unlock();
  log({ op: cmd, id: v.id, comment: comment.id });
  console.log(JSON.stringify({ ok: true, comment, todo: t }));
} else if (cmd === "todo-done" || cmd === "todo-reopen") {
  const { v } = todoInput(cmd, ["id"]);
  lock(TODOS_FILE + ".lock"); const f = loadTodos();
  const k = f.t.items.findIndex((x) => x.id === v.id), t = findTodo(f, cmd, v.id);
  const done = cmd === "todo-done";
  // Completing a parent leaves its subtasks as they are.
  if (!!t.done_at === done) { console.log(JSON.stringify({ ok: true, status: done ? "already-done" : "already-open", todo: t })); process.exit(0); }
  const now = new Date().toISOString();
  f.t.items[k] = todoOrder({ ...t, updated_at: now, done_at: done ? now : undefined });
  saveTodos(f, f.t); unlock();
  log({ op: cmd, id: v.id });
  console.log(JSON.stringify({ ok: true, status: done ? "done" : "reopened", todo: f.t.items[k] }));
} else if (cmd === "hotfix-list" || cmd === "hotfix-track" || cmd === "hotfix-untrack") {
  const list = cmd === "hotfix-list";
  const pin = list ? null : parseHotfixPin(args[0]);
  if (args.length !== (list ? 0 : 1) || (!list && !pin)) {
    die(2, `${cmd}: usage: ab ${cmd}${list ? "" : " https://github.com/OWNER/REPO/pull/N"}`);
  }
  if (pin) lock(PINS_FILE + ".lock");
  let pins;
  try {
    pins = readHotfixPins(PINS_FILE).map(({ url }) => url);
  } catch (error) {
    die(2, `${cmd}: could not read ${PINS_FILE}: ${error.message}`);
  }
  if (!pin) {
    console.log(JSON.stringify(pins));
  } else {
    const index = pins.findIndex((url) => url.toLowerCase() === pin.url.toLowerCase());
    const tracking = cmd === "hotfix-track";
    const changed = tracking ? index === -1 : index !== -1;
    if (changed) {
      if (tracking) pins.push(pin.url);
      else pins.splice(index, 1);
      writeAtomic(PINS_FILE, JSON.stringify(pins, null, 2) + "\n");
    }
    unlock();
    if (changed && !process.env.AB_NO_SERVER) {
      try {
        await fetch(URL_ + "/__ab/feed/refresh", { method: "POST", signal: AbortSignal.timeout(1500) });
      } catch {}
    }
    console.log(JSON.stringify({ ok: true, url: pin.url, status: changed ? "changed" : "unchanged" }));
  }
} else if (cmd === "todo-list") {
  const view = flag(args, "--view") ?? "all";
  if (args.length || !["today", "upcoming", "done", "all"].includes(view)) die(2, "todo-list: usage: ab todo-list [--view today|upcoming|done|all]");
  const items = loadTodos().t.items;
  let out = items;
  if (view !== "all") {
    const { compareTodoPriority, sortDoneTodos, todoRows } = await appModule("todos.ts");
    const rows = todoRows(items, view === "done");
    if (view === "done") {
      out = sortDoneTodos(rows);
    } else {
      // Preserve the CLI's original date filters and ordering for existing callers.
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(new Date());
      const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
      const today = year + "-" + month + "-" + day;
      const dueDay = (t) => t.due?.date ?? "~";
      const dueTime = (t) => t.due?.time ?? "24:00";
      const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
      const byDay = (a, b) => cmp(dueDay(a), dueDay(b));
      const byPriority = (a, b) => compareTodoPriority(a, b) || byDay(a, b) || cmp(dueTime(a), dueTime(b)) || cmp(a.created_at, b.created_at);
      out = view === "today"
        ? rows.filter((t) => dueDay(t) <= today).sort(byPriority)
        : rows.filter((t) => dueDay(t) > today).sort((a, b) => byDay(a, b) || byPriority(a, b));
    }
  }
  console.log(JSON.stringify(out));
} else {
  die(2, "usage: ab raise|lint-card|answer|clear|restore|priority|glance|hot|unhot|hotfix-track|hotfix-untrack|hotfix-list|open|check|lint|backfill-stamps|backfill-titles|payroll-refresh|payroll-testable|payroll-path|documents-refresh|crm-refresh|documents-testable|todo-add|todo-update|todo-comment|todo-done|todo-reopen|todo-list (see header of " + process.argv[1] + ")");
}
