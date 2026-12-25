// Headless check of one app answer against an already-running board. Opens a fresh Chrome profile
// and reports whether delivery used the direct webhook POST or the /__ab/webhook fallback.
//
//   node e2e/webhook-check.mjs --url http://127.0.0.1:8085 --id <decision_id> [--option <option_id>]
//
// The script masks webhook URLs and keeps headers, bodies, env values and the stored payload private.
// Prints one JSON line. Exit 0 if delivered, 1 otherwise.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import puppeteer from "puppeteer-core";

const STORAGE_KEY = "action-board:app-answers";
const FALLBACK_PATH = "/__ab/webhook";
const BOARD_PATH = "/__ab/board";
const WAIT_MS = 20000;
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");

const USAGE = "Usage: node e2e/webhook-check.mjs --url http://127.0.0.1:8085 --id <decision_id> [--option <option_id>]";

const { values: opts } = parseArgs({
  options: {
    url: { type: "string" },
    id: { type: "string" },
    option: { type: "string" },
  },
});
if (!opts.url || !opts.id) {
  console.error(USAGE);
  process.exit(2);
}
const boardUrl = new URL(opts.url);
const ORIGIN = boardUrl.origin;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isBoard = (u) => {
  try {
    return new URL(u).origin === ORIGIN;
  } catch {
    return false;
  }
};
// Replaces every http(s) URL that is not on the board origin with "<webhook>".
const mask = (text) => String(text).replace(/https?:\/\/[^\s'"`<>()]+/g, (u) => (isBoard(u) ? u : "<webhook>"));

const result = {
  decision_id: opts.id,
  card_hidden: false,
  status: null,
  attempts: 0,
  last_http: null,
  direct: { attempted: false, ok: false, http: null, error: null },
  fallback: { attempted: false, http: null },
  delivered_via: null,
  cors_console_messages: [],
  header_marker: null,
};

// Always a throwaway profile, never the user's own Chrome profile or its localStorage.
const profile = mkdtempSync(join(tmpdir(), "ab-webhook-check-"));
let browser;
let error = null;
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, async () => {
    await browser?.close().catch(() => undefined);
    rmSync(profile, { recursive: true, force: true });
    process.exit(1);
  });
}

// Network: per request, only kind, method, failure text and status. Never the URL, headers or body.
function trackNetwork(page) {
  const requests = new Map();
  page.on("request", (req) => {
    const url = req.url();
    if (isBoard(url)) {
      if (new URL(url).pathname === FALLBACK_PATH) requests.set(req, { kind: "fallback", method: req.method(), failed: false, error: null, http: null });
    } else if (["fetch", "xhr"].includes(req.resourceType())) {
      requests.set(req, { kind: "direct", method: req.method(), failed: false, error: null, http: null });
    }
  });
  page.on("response", (res) => {
    const rec = requests.get(res.request());
    if (rec) rec.http = res.status();
  });
  page.on("requestfailed", (req) => {
    const rec = requests.get(req);
    if (rec) Object.assign(rec, { failed: true, error: req.failure()?.errorText ?? "failed" });
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (/CORS|Access-Control/i.test(text)) result.cors_console_messages.push(mask(text));
  });
  return requests;
}

function summarizeNetwork(requests) {
  const direct = [...requests.values()].filter((r) => r.kind === "direct");
  const fallback = [...requests.values()].filter((r) => r.kind === "fallback");
  const okDirect = direct.find((r) => !r.failed && r.http >= 200 && r.http < 300);
  const lastDirect = okDirect ?? direct.at(-1);
  if (lastDirect) {
    result.direct = { attempted: true, ok: Boolean(okDirect), http: lastDirect.http, error: lastDirect.error };
  }
  if (fallback.length) result.fallback = { attempted: true, http: fallback.at(-1).http };
  if (result.status === "delivered") result.delivered_via = okDirect ? "direct" : fallback.length ? "fallback" : null;
}

const readMarker = (page) => page.$eval(".marker", (e) => e.textContent).catch(() => null);

// Polls `read` (status, attempts, last_http only) until delivered or failed, or no webhook is set up.
async function waitForDelivery(page, read) {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const rec = await read();
    if (rec) Object.assign(result, rec);
    if (rec && (rec.status === "delivered" || rec.status === "failed")) break;
    // Without a webhook URL it stays pending forever; no point waiting the full 20s.
    if (/not set up/i.test((await readMarker(page)) ?? "")) break;
    if (Date.now() > end) break;
    await sleep(200);
  }
  await sleep(300); // let the last request/console events land
}

async function launch() {
  const args = process.getuid?.() === 0 ? ["--no-sandbox"] : [];
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: profile, args });
  return browser.newPage();
}

async function checkAnswer() {
  // The option buttons carry only labels, so map --option to a button position via the board feed.
  const board = await (await fetch(new URL(BOARD_PATH, ORIGIN))).json();
  const decision = board.decisions?.find((d) => d.id === opts.id);
  if (!decision) throw new Error(`decision ${opts.id} is not on the board`);
  if (decision.answer) throw new Error(`decision ${opts.id} is already answered in board.ts`);
  const optionIndex = opts.option ? decision.options.findIndex((o) => o.id === opts.option) : 0;
  if (optionIndex < 0) throw new Error(`decision ${opts.id} has no option ${opts.option}`);

  const page = await launch();
  const requests = trackNetwork(page);
  await page.goto(boardUrl.href, { waitUntil: "domcontentloaded" });
  const cardSel = `article[data-decision-id=${JSON.stringify(opts.id)}]`;
  await page.waitForSelector(cardSel, { timeout: WAIT_MS });

  const buttons = await page.$$(`${cardSel} .options button`);
  if (!buttons[optionIndex]) throw new Error(`option button ${optionIndex + 1} not found on the card`);
  await buttons[optionIndex].click();
  if (decision.multiSelect) await page.click(`${cardSel} .submit-row button`);

  await waitForDelivery(page, () =>
    page.evaluate(
      (key, id) => {
        try {
          const r = JSON.parse(localStorage.getItem(key) ?? "{}")[id];
          return r ? { status: r.status, attempts: r.attempts, last_http: r.last_http } : null;
        } catch {
          return null;
        }
      },
      STORAGE_KEY,
      opts.id,
    ),
  );

  result.card_hidden = (await page.$(cardSel)) === null;
  result.header_marker = await readMarker(page);
  summarizeNetwork(requests);
}

try {
  await checkAnswer();
} catch (err) {
  error = mask(err?.message ?? err);
} finally {
  await browser?.close().catch(() => undefined);
  rmSync(profile, { recursive: true, force: true });
}

console.log(JSON.stringify(error ? { ...result, error } : result));
process.exit(result.status === "delivered" ? 0 : 1);
