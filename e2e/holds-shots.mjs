import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const URL_ = (process.env.AB_URL || "http://127.0.0.1:8085").replace(/\/$/, "");
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const RUNS = join(ROOT, "runs");
const state = ":is(.hold-card, .holds-empty, .holds-error)";

async function step(label, fn) {
  try {
    await fn();
    console.log(`PASS ${label}`);
  } catch (error) {
    console.log(`FAIL ${label} -- ${error.message}`);
    process.exitCode = 1;
  }
}

let browser;
try {
  mkdirSync(RUNS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  await step("Holds tab screenshot (runs/holds-tab.png)", async () => {
    await page.goto(`${URL_}/#holds`, { waitUntil: "load" });
    await page.waitForSelector(`#panel-holds:not([hidden]) ${state}`, { timeout: 5000 });
    await page.screenshot({ path: join(RUNS, "holds-tab.png") });
  });

  await step("Board home screenshot (runs/holds-home.png)", async () => {
    await page.goto(`${URL_}/`, { waitUntil: "load" });
    await page.waitForSelector("#panel-board:not([hidden]) .top", { timeout: 5000 });
    await page.waitForSelector('#panel-board .top a[href="#holds"], #panel-holds .holds-error', { timeout: 5000 });
    await page.screenshot({ path: join(RUNS, "holds-home.png") });
  });
} catch (error) {
  console.log(`FAIL screenshot setup -- ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
