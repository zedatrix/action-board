// Payroll project tab check against the RUNNING dev server (default http://127.0.0.1:8085, AB_URL to change).
// Screenshots: runs/payroll-tab.png (desktop), runs/payroll-tab-360.png (360px wide), runs/board-tab.png (default tab).
// Then a live round trip on the real app/src/data/payroll.ts, only through bin/ab.mjs payroll-refresh and only with the
// counts already in the file: once with updated_at = now (the open page must show the new time with no reload, via
// Vite HMR), then once with the file's own updated_at, which must leave payroll.ts byte for byte as it was.
// Never touches board.ts or .env files. Prints one PASS/FAIL line per step.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import puppeteer from "puppeteer-core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const URL_ = process.env.AB_URL || "http://127.0.0.1:8085";
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const AB = join(ROOT, "bin/ab.mjs");
const PAYROLL = join(ROOT, "app/src/data/payroll.ts");
const TOTALS = process.env.PAYROLL_TOTALS || "86,10,257,343";

const results = [];
async function step(label, fn) {
  try {
    const note = await fn();
    results.push(true);
    console.log(`PASS ${label}${note ? ` -- ${note}` : ""}`);
  } catch (err) {
    results.push(false);
    console.log(`FAIL ${label} -- ${err?.message ?? err}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const readPayroll = () => {
  const s = readFileSync(PAYROLL, "utf8");
  const A = "/* PAYROLL-JSON-START */";
  return { text: s, p: JSON.parse(s.slice(s.indexOf(A) + A.length, s.indexOf("/* PAYROLL-JSON-END */"))) };
};
const refresh = (p, updated_at) =>
  promisify(execFile)(process.execPath, [AB, "payroll-refresh", JSON.stringify({
    updated_at,
    milestones: p.milestones.map(({ id, done, in_progress, left, total }) => ({ id, done, in_progress, left, total })),
  })]).then((r) => JSON.parse(r.stdout));

// The table as the page shows it: body row count, the total row's numbers, and the "Last updated" time.
const tableState = (page) =>
  page.evaluate(() => {
    const panel = document.getElementById("panel-payroll");
    return {
      rows: panel.querySelectorAll("tbody tr").length,
      totals: [...panel.querySelectorAll("tfoot td")].map((td) => td.textContent).join(","),
      totalBold: getComputedStyle(panel.querySelector("tfoot td")).fontWeight,
      time: panel.querySelector("time")?.textContent,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      tableOverflow: panel.querySelector(".payroll-wrap").scrollWidth - panel.querySelector(".payroll-wrap").clientWidth,
    };
  });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const shot = (name) => page.screenshot({ path: join(ROOT, "runs", name), fullPage: true });

await step("payroll tab at #payroll, desktop", async () => {
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${URL_}/#payroll`, { waitUntil: "load" });
  await page.waitForSelector("#panel-payroll:not([hidden]) table");
  const sel = await page.$eval('[role="tab"][aria-selected="true"]', (t) => t.textContent);
  const s = await tableState(page);
  assert(sel === "Payroll project", `selected tab ${sel}`);
  assert(s.rows === 12 && s.totals === TOTALS, `rows ${s.rows}, totals ${s.totals}`);
  assert(Number(s.totalBold) >= 700, `total row weight ${s.totalBold}`);
  await shot("payroll-tab.png");
  return `${s.rows} rows, All milestones ${s.totals}, ${s.time}`;
});

await step("payroll tab at 360px wide", async () => {
  await page.setViewport({ width: 360, height: 800 });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("#panel-payroll:not([hidden]) table");
  const s = await tableState(page);
  assert(s.rows === 12 && s.totals === TOTALS, `rows ${s.rows}, totals ${s.totals}`);
  assert(s.overflow <= 0, `page scrolls sideways by ${s.overflow}px`);
  assert(s.tableOverflow <= 0, `table scrolls sideways by ${s.tableOverflow}px`);
  await shot("payroll-tab-360.png");
  return "no sideways scroll on the page or in the table";
});

await step("board tab is the default (no hash) and still renders", async () => {
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(URL_, { waitUntil: "load" });
  await page.waitForSelector("#panel-board:not([hidden]) .kicker");
  const info = await page.evaluate(() => ({
    sel: document.querySelector('[role="tab"][aria-selected="true"]').textContent,
    kicker: document.querySelector("#panel-board .kicker").textContent,
    panels: document.querySelectorAll("#panel-board .panel").length,
    payrollHidden: document.getElementById("panel-payroll").hidden,
    hash: location.hash,
  }));
  assert(info.sel === "Board" && info.payrollHidden && info.hash === "", JSON.stringify(info));
  assert(/Needs you/.test(info.kicker) && info.panels === 3, JSON.stringify(info));
  await shot("board-tab.png");
  return `${info.kicker.replace(/\s+/g, " ")}, ${info.panels} glance panels`;
});

await step("clicking Payroll project sets #payroll; a reload keeps it", async () => {
  await page.click("#tab-payroll");
  assert((await page.evaluate(() => location.hash)) === "#payroll", "hash not set");
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("#panel-payroll:not([hidden]) table");
});

const before = readPayroll();
await step("live: payroll-refresh on the real payroll.ts shows with no reload", async () => {
  await page.evaluate(() => (window.__sameDocument = true));
  const now = new Date();
  now.setSeconds(0, 0);
  const out = await refresh(before.p, now.toISOString());
  assert(out.ok && Object.values(out.totals).join(",") === TOTALS, JSON.stringify(out));
  const t0 = Date.now();
  const want = await page.evaluate((iso) => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
    return f.format(new Date(iso)).replace(/[  ]/g, " ") + " ET";
  }, out.updated_at);
  await page.waitForFunction((w) => document.querySelector("#panel-payroll time")?.textContent === w, { timeout: 5000 }, want);
  const ms = Date.now() - t0;
  assert(await page.evaluate(() => window.__sameDocument === true), "the page reloaded");
  const s = await tableState(page);
  assert(s.totals === TOTALS, `totals ${s.totals}`);
  return `"${want}" shown after ${ms}ms, same document, totals ${s.totals}`;
});

await step("live: payroll-refresh with the file's own data round-trips byte for byte", async () => {
  const out = await refresh(before.p, before.p.updated_at);
  assert(out.ok && out.updated_at === before.p.updated_at, JSON.stringify(out));
  assert(readPayroll().text === before.text, "payroll.ts differs from before");
  await page.waitForFunction((w) => document.querySelector("#panel-payroll time")?.getAttribute("datetime") === w, { timeout: 5000 }, before.p.updated_at);
  const s = await tableState(page);
  assert(s.rows === 12 && s.totals === TOTALS, `rows ${s.rows}, totals ${s.totals}`);
  assert(await page.evaluate(() => window.__sameDocument === true), "the page reloaded");
  await shot("payroll-tab.png");
  return `${JSON.stringify(out)}; page shows ${s.totals}, ${s.time}`;
});

await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`passed ${results.length - failed} failed ${failed}`);
process.exit(failed ? 1 : 0);
