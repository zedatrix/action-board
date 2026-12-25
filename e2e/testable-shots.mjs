// "Testable in the UI" check against the RUNNING dev server (default http://127.0.0.1:8085, AB_URL to change).
// Saves the real app/src/data/payroll-testable.ts, upserts one demo item through bin/ab.mjs payroll-testable, checks the
// open page shows it with no reload (Vite HMR) and screenshots runs/testable.png (desktop) and runs/testable-360.png.
// Then restores the file with a full replace (no items, the file's own updated_at), confirms it is byte for byte as it
// was, and screenshots the empty state to runs/testable-empty.png. If anything fails midway the saved text is written
// back. Never touches board.ts, payroll.ts or .env files. Prints one PASS/FAIL line per step.
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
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
const FILE = join(ROOT, "app/src/data/payroll-testable.ts");
const DEMO = {
  title: "Demo item",
  where: "/payroll",
  how_to_test: "Open the page.",
  milestone: "ROWS-5296",
  ticket: "ROWS-1",
  pr_url: "https://github.com/example/example/pull/1",
};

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

const original = readFileSync(FILE, "utf8");
const A = "/* TESTABLE-JSON-START */";
const saved = JSON.parse(original.slice(original.indexOf(A) + A.length, original.indexOf("/* TESTABLE-JSON-END */")));
const payrollSource = readFileSync(join(ROOT, "app/src/data/payroll.ts"), "utf8");
const payrollStart = "/* PAYROLL-JSON-START */";
const payroll = JSON.parse(payrollSource.slice(payrollSource.indexOf(payrollStart) + payrollStart.length, payrollSource.indexOf("/* PAYROLL-JSON-END */")));
const milestoneUrl = payroll.milestones.find((milestone) => milestone.id === DEMO.milestone).url;
const ab = (input) => promisify(execFile)(process.execPath, [AB, "payroll-testable", JSON.stringify(input)]).then((r) => JSON.parse(r.stdout));

// The section as the page shows it.
const sectionState = (page) =>
  page.evaluate(() => {
    const s = document.querySelector("#panel-payroll .testable");
    const links = (el) => [...el.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.target, a.rel]);
    return {
      heading: s.querySelector("h2").textContent,
      time: s.querySelector("time")?.textContent,
      empty: s.querySelector(".empty")?.textContent ?? null,
      items: [...s.querySelectorAll(".testable-item")].map((li) => ({
        title: li.querySelector(".testable-title").textContent,
        badge: li.querySelector(".testable-new")?.textContent ?? null,
        how: li.querySelector(".testable-how").textContent,
        links: links(li),
      })),
      belowTable: !!(document.querySelector("#panel-payroll table").compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
const waitFor = (page, fn, arg) => page.waitForFunction(fn, { timeout: 5000 }, arg);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
const shot = (name) => page.screenshot({ path: join(ROOT, "runs", name), fullPage: true });

try {
  await step("section renders below the table at #payroll", async () => {
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(`${URL_}/#payroll`, { waitUntil: "load" });
    await page.waitForSelector("#panel-payroll:not([hidden]) .testable");
    const s = await sectionState(page);
    assert(s.belowTable, "section is not below the table");
    assert(s.heading === `Testable in the UI ${saved.items.length}`, `heading ${s.heading}`);
    assert(/^[A-Z][a-z]{2} \d+, \d{4}, \d+:\d\d [AP]M ET$/.test(s.time ?? ""), `time ${s.time}`);
    return `${s.heading}, Last updated ${s.time}`;
  });

  await step("upsert the demo item into the real file; the open page shows it with no reload", async () => {
    await page.evaluate(() => (window.__noReload = true));
    const r = await ab({ upsert: [DEMO] });
    assert(r.ok && r.mode === "upsert" && r.added === 1, JSON.stringify(r));
    await waitFor(page, (t) => [...document.querySelectorAll(".testable-title")].some((e) => e.textContent === t), DEMO.title);
    assert(await page.evaluate(() => window.__noReload === true), "page reloaded");
    const s = await sectionState(page);
    const demo = s.items.find((i) => i.title === DEMO.title);
    assert(demo.badge === "new", `badge ${demo.badge}`);
    assert(demo.how === DEMO.how_to_test, `how ${demo.how}`);
    const want = [
      ["/payroll", "https://payroll-dev.rowstest.com/payroll"],
      ["M2 Landing page", milestoneUrl],
      ["ROWS-1", "https://linear.app/rows/issue/ROWS-1"],
      ["PR", DEMO.pr_url],
    ];
    assert(JSON.stringify(demo.links.map(([t, h]) => [t, h])) === JSON.stringify(want), JSON.stringify(demo.links));
    assert(demo.links.every(([, , target, rel]) => target === "_blank" && rel === "noopener"), "target/rel");
    await shot("testable.png");
    return `${JSON.stringify(r)}; ${demo.links.map(([t]) => t).join(" | ")}`;
  });

  await step("demo item at 360px wide: no horizontal overflow", async () => {
    await page.setViewport({ width: 360, height: 800 });
    await new Promise((r) => setTimeout(r, 300));
    const s = await sectionState(page);
    assert(s.overflow <= 0, `page overflows by ${s.overflow}px`);
    await shot("testable-360.png");
    await page.setViewport({ width: 1280, height: 900 });
  });
} finally {
  await step("restore: full replace with no items and the original updated_at", async () => {
    const r = await ab({ items: saved.items, updated_at: saved.updated_at });
    const same = readFileSync(FILE, "utf8") === original;
    if (!same) writeFileSync(FILE, original);
    assert(same, "file differed after restore; wrote the saved text back");
    return `${JSON.stringify(r)}; byte-identical`;
  });
}

await step("empty state after restore, with no reload", async () => {
  await waitFor(page, (n) => document.querySelectorAll(".testable-item").length === n, saved.items.length);
  const s = await sectionState(page);
  if (saved.items.length === 0) assert(s.empty === "Nothing testable yet.", `empty ${s.empty}`);
  assert(await page.evaluate(() => window.__noReload === true), "page reloaded");
  await shot("testable-empty.png");
  return s.empty ?? `${s.items.length} items`;
});

await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
