import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { packagedApp } from "./release-gate.mjs";

const repo = resolve(import.meta.dirname, "..");
const fixture = join(import.meta.dirname, "smoke-fixture");
// Each query should identify its seeded item. The kind list comes from app/src/search.ts.
const queries = {
  decision: "Website preview rollout",
  pr: "Fix checkout retry",
  "feed-pr": "Resize preview thumbnails",
  ticket: "Add a cookie banner",
  todo: "Email the pilot access checklist",
  milestone: "M1 Design and content",
  "project-total": "All milestones",
  "project-overview": "Website relaunch",
};
const historyQuery = "Preview draft recipients";
const reraisedId = "sample-preview";
const knownDecision = '[data-search-id="decision:sample-preview"]';
const searchInput = ".board-search input";
const timeout = 15_000;
const searchWait = { timeout: 4000, polling: 100 };

function extractSearchList(source, name, description, entryPattern) {
  const list = source.match(new RegExp(`\\bexport const ${name}\\s*=\\s*\\[([^\\]]*)\\]`))?.[1];
  assert(list?.trim(), `No ${description} found in search.ts`);
  const entries = list.trim().replace(/,$/, "").split(",").map((entry) => {
    const value = entry.trim().match(entryPattern)?.[2];
    assert(value, `Invalid ${name} entry: ${entry.trim()}`);
    return value;
  });
  assert.equal(new Set(entries).size, entries.length, `${name} contains a duplicate`);
  return entries;
}

export function extractSearchKinds(source) {
  return extractSearchList(source, "SEARCH_KINDS", "search kinds", /^(["'])([\w-]+)\1$/);
}

export function extractDecisionSections(source) {
  return extractSearchList(source, "DECISION_SECTIONS", "decision sections", /^(["'])([\w -]+)\1$/);
}

export function formatResult(number, name, failure) {
  if (!failure) return `PASS ${number} ${name}`;
  const reason = failure.reason.replace(/\s+/g, " ").trim();
  return `FAIL ${number} ${name}: ${reason} screenshot=${failure.screenshot}`;
}

function seed(home) {
  const app = join(home, "app");
  const data = join(app, "src/data");
  const sourceApp = join(repo, "app");
  const seedFiles = ["board.ts", "todos.ts", "project.ts"];
  cpSync(sourceApp, app, {
    recursive: true,
    filter: (source) => {
      const name = basename(source);
      return !["node_modules", "dist", ".vite", ".pr-feed.json"].includes(name)
        && !name.startsWith(".env") && !/\.(?:log|jsonl|tmp)$/.test(name)
        && !seedFiles.some((file) => source === join(sourceApp, "src/data", file));
    },
  });
  symlinkSync(join(sourceApp, "node_modules"), join(app, "node_modules"), "dir");
  cpSync(join(repo, "bin"), join(home, "bin"), { recursive: true });
  for (const file of seedFiles) cpSync(join(fixture, file), join(data, file));
  cpSync(join(fixture, "feed.json"), join(app, ".pr-feed.json"));
  // Vite's default cache is under node_modules, which points back to the checkout.
  writeFileSync(join(app, "vite.smoke.config.mjs"), `
import config from "./vite.config.ts";
export default async (env) => ({ ...await config(env), cacheDir: ".vite" });
`);
  mkdirSync(join(home, "desktop", ".userdata"), { recursive: true });
  return join(data, "board.ts");
}

async function freePort(exclude) {
  const server = createServer();
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port === exclude ? freePort(exclude) : port;
}

async function waitFor(read, message, signal, deadline = Date.now() + timeout) {
  do {
    signal.throwIfAborted();
    const result = await read();
    if (result) return result;
    await delay(100, undefined, { signal });
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function httpReady(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(500) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

export function checkVisible(selector, title, tab, after) {
  const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
  const root = document.getElementById("root");
  if (root?.innerText.includes("Something broke, reload")) throw new Error("RootErrorBoundary rendered");
  if (!root?.children.length || !document.body.innerText.trim() || !document.body.checkVisibility()) return false;
  if (after !== undefined && performance.timeOrigin === after) return false;
  const panel = document.getElementById(`panel-${tab}`);
  const item = panel?.querySelector(selector);
  return !panel?.hidden && item?.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    && item.getClientRects().length > 0 && normalize(item.innerText).includes(normalize(title));
}

async function showSearch(page) {
  await page.keyboard.down("Meta");
  try {
    await page.keyboard.press("KeyK");
  } finally {
    await page.keyboard.up("Meta");
  }
  await page.waitForFunction((selector) => {
    const input = document.querySelector(selector);
    return input && input === document.activeElement;
  }, searchWait, searchInput);
}

async function closeSearch(page) {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".board-search"), searchWait);
}

async function searchAndJump(page, kind, query, decisionSection) {
  await closeSearch(page);
  await showSearch(page);
  await page.keyboard.type(query);
  const options = `.board-search [role="option"]`;
  const matchesKind = `:is([data-result-id="${kind}"], [data-result-id^="${kind}:"])`;
  const handle = await page.waitForFunction((selector) => document.querySelector(selector), searchWait, options + matchesKind);
  const result = handle.asElement();
  assert(result, `Query "${query}" must match at least one ${kind} entry`);
  const id = await result.evaluate((element) => element.dataset.resultId);
  await result.click();
  const tab = await page.$eval('[role="tab"][aria-selected="true"]', (el) => el.getAttribute("aria-controls").slice(6));
  if (decisionSection) assert.equal(tab, "board");
  const item = `[data-search-id=${JSON.stringify(id)}].search-highlight`;
  await page.waitForFunction(checkVisible, searchWait,
    decisionSection ? `${decisionSection.scope} ${item}` : item, query, tab);
  if (decisionSection) {
    const heading = await page.$eval(decisionSection.heading, (el) => el.textContent.trim());
    assert(heading.startsWith(`${decisionSection.name} `), `Missing ${decisionSection.name} section heading`);
  }
}

async function runSmoke(binary) {
  const home = mkdtempSync(join(tmpdir(), "action-board-smoke-"));
  const stop = new AbortController();
  const interrupt = () => stop.abort(new Error("Smoke interrupted"));
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, interrupt);
  const children = [];
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(ACTION_BOARD_|AB_|ELECTRON_|NODE_OPTIONS$|NODE_ENV$)/.test(key)));
  Object.assign(env, {
    ACTION_BOARD_HOME: home, ACTION_BOARD_SMOKE: "1", ACTION_BOARD_FEED: "off",
    npm_config_cache: join(home, ".npm-cache"),
  });
  let boardFile, browser, page;
  let failed = false;
  const appLog = join(home, "electron.log");

  function start(command, args, cwd, log) {
    const fd = openSync(log, "w");
    try {
      const child = spawn(command, args, { cwd, env, detached: true, stdio: ["ignore", fd, fd] });
      child.on("error", (error) => { child.startError = error; });
      children.push(child);
      return child;
    } finally {
      closeSync(fd);
    }
  }

  async function step(number, name, check) {
    try {
      stop.signal.throwIfAborted();
      await check();
      stop.signal.throwIfAborted();
      console.log(formatResult(number, name));
    } catch (error) {
      failed = true;
      const screenshot = join(home, `${number}.png`);
      let reason = error.message;
      try {
        await page?.screenshot({ path: screenshot });
      } catch {
        // A crashed renderer or an app that failed to open may be unable to supply a screenshot.
      }
      if (!existsSync(screenshot)) reason += " (screenshot unavailable)";
      console.log(formatResult(number, name, { reason, screenshot }));
    }
  }

  function openPage() {
    assert(page && !page.isClosed(), "The app window is unavailable");
    return page;
  }

  try {
    await step("1", "Window renders board", async () => {
      assert.equal(process.platform, "darwin", "The packaged app requires macOS");
      assert(existsSync(binary), `Packaged app binary is missing at ${binary}`);
      const requireE2E = createRequire(new URL("../e2e/package.json", import.meta.url));
      let puppeteer;
      try {
        puppeteer = requireE2E("puppeteer-core");
      } catch (error) {
        if (error.code !== "MODULE_NOT_FOUND") throw error;
        throw new Error("Install the locked puppeteer-core dependency with npm ci in e2e/");
      }

      boardFile = seed(home);
      const port = await freePort();
      const debugPort = await freePort(port);
      env.ACTION_BOARD_PORT = String(port);
      env.AB_FILE = boardFile;
      env.AB_URL = `http://127.0.0.1:${port}`;
      const vite = start("npx", ["--offline", "--no", "--", "vite", "--port", String(port),
        "--strictPort", "--host", "127.0.0.1", "--config", "vite.smoke.config.mjs"], join(home, "app"), join(home, "vite.log"));
      const ready = (child, name, url, deadline) => waitFor(() => {
        if (child.startError) throw child.startError;
        assert(child.exitCode === null && child.signalCode === null, `${name} exited. See its log in ${home}`);
        return httpReady(url);
      }, `${name} did not start. See its log in ${home}`, stop.signal, deadline);
      await ready(vite, "Vite", env.AB_URL + "/__ab/board");

      const browserURL = `http://127.0.0.1:${debugPort}`;
      const deadline = Date.now() + timeout;
      const electron = start(binary, [`--remote-debugging-port=${debugPort}`], home, appLog);
      await ready(electron, "Electron debugging endpoint", browserURL + "/json/version", deadline);
      browser = await puppeteer.connect({ browserURL, protocolTimeout: 30000 });
      const target = await browser.waitForTarget((target) => target.type() === "page" && target.url() !== "", {
        timeout: Math.max(1, deadline - Date.now()), signal: stop.signal,
      });
      page = await target.page();
      // Puppeteer emits a page error when the intentional crash happens.
      page.on("error", () => {});
      await page.waitForFunction(checkVisible, { timeout: Math.max(1, deadline - Date.now()), polling: 100, signal: stop.signal },
        knownDecision, queries.decision, "board");
    });

    await step("2", "Cmd-K opens and focuses search", () => showSearch(openPage()));

    let kinds = [];
    let decisionSections = [];
    try {
      const source = readFileSync(join(repo, "app/src/search.ts"), "utf8");
      kinds = extractSearchKinds(source);
      decisionSections = extractDecisionSections(source);
      assert.equal(decisionSections.length, 2, "Seeded search checks must cover every declared decision section");
    } catch (error) {
      await step("3", "Read search kinds and decision sections", () => { throw error; });
    }
    const [needsYouSection, historySection] = decisionSections;
    for (const [index, kind] of kinds.entries()) {
      // a..z, aa..az, etc. keeps each kind on its own numbered line.
      let suffix = "";
      for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) {
        suffix = String.fromCharCode(97 + (i - 1) % 26) + suffix;
      }
      await step(`3${suffix}`, `Search ${kind}`, async () => {
        const query = Object.hasOwn(queries, kind) && queries[kind];
        assert(query, `No seeded query for search kind "${kind}"`);
        const page = openPage();
        await searchAndJump(page, kind, query, kind === "decision" ? {
          name: needsYouSection, scope: ".needs-you > .queue", heading: "#panel-board .needs-you > h2",
        } : undefined);
        await closeSearch(page);
      });
    }

    await step("3-history", "Search decision history", async () => {
      const page = openPage();
      await searchAndJump(page, "decision", historyQuery, {
        name: historySection, scope: ".decision-history[open]", heading: "#panel-board .decision-history > summary",
      });
      await showSearch(page);
      await closeSearch(page);
    });

    await step("4", "Badge agrees with board, CLI and Needs you", async () => {
      const page = openPage();
      await closeSearch(page);
      await page.click("#tab-board");
      const answers = readFileSync(join(fixture, "local-answers.json"), "utf8");
      const { parseBoardSource } = await import("../app/src/data/parse.ts");
      const board = parseBoardSource(readFileSync(boardFile, "utf8"));
      const open = board.decisions.filter((decision) => !decision.answer).map(({ id }) => id);
      const reraised = board.decisions.find(({ id }) => id === reraisedId);
      const previous = JSON.parse(answers)[reraisedId].payload;
      assert.equal(previous.decision_id, reraised.id);
      assert(Date.parse(reraised.created_at) < Date.parse(previous.answered_at)
        && Date.parse(previous.answered_at) < Date.parse(reraised.updated_at), "Fixture must contain an earlier local answer");
      assert(open.includes(reraisedId), "Re-raised decision is missing from the open file decisions");

      // Install the old answer before React reads localStorage on this navigation.
      const init = await page.evaluateOnNewDocument((origin, answers) => {
        if (location.origin === origin) localStorage.setItem("action-board:app-answers", answers);
      }, env.AB_URL, answers);
      try {
        await page.reload({ timeout });
        await page.waitForFunction(checkVisible, { timeout, polling: 100 }, knownDecision, queries.decision, "board");
      } finally {
        await page.removeScriptToEvaluateOnNewDocument(init.identifier);
      }

      const statusFile = join(home, "desktop", ".userdata", "status.json");
      const status = await waitFor(() => {
        try {
          const value = JSON.parse(readFileSync(statusFile, "utf8"));
          return value.serverUp && value;
        } catch (error) {
          if (error.code === "ENOENT" || error instanceof SyntaxError) return false;
          throw error;
        }
      }, "Electron did not report a live badge", stop.signal);
      const cli = JSON.parse(execFileSync(process.execPath, [join(home, "bin", "ab.mjs"), "check"], {
        cwd: home, env, encoding: "utf8", timeout: 5000,
      }));
      const needsYou = await page.$$eval("#panel-board h2.kicker", (headings, section) => {
        const heading = headings.find((el) => el.textContent.trim().startsWith(section));
        return heading?.querySelector(".n")?.textContent?.trim();
      }, needsYouSection);
      assert.deepEqual([...cli.open_on_board].sort(), [...open].sort(), "CLI open decision IDs differ from the file");
      assert.equal(status.badge, String(open.length), "Dock badge differs from the file count");
      assert.equal(status.openCount, open.length, "Desktop open count differs from the file count");
      assert.equal(needsYou, String(open.length), "Needs you count differs from the file count");
    });

    await step("5", "Renderer reloads after a crash", async () => {
      const page = openPage();
      await closeSearch(page);
      await page.click("#tab-board");
      const before = await page.evaluate(() => performance.timeOrigin);
      const logOffset = readFileSync(appLog).length;
      const session = await page.createCDPSession();
      const deadline = Date.now() + timeout;
      // A crashed renderer may drop the CDP reply. Verify Electron observed the exit and a new document loads.
      void session.send("Page.crash").catch(() => {});
      await waitFor(() => readFileSync(appLog).subarray(logOffset).toString().includes("renderer process gone:"),
        "Electron did not report a renderer crash", stop.signal, deadline);
      await page.waitForFunction(checkVisible, { timeout: Math.max(1, deadline - Date.now()), polling: 100, signal: stop.signal },
        knownDecision, queries.decision, "board", before);
    });
  } finally {
    try {
      await browser?.disconnect();
    } finally {
      for (const child of children.reverse()) {
        if (!child.pid) continue;
        // Vite runs under npx and Electron has helper processes. Terminate each process group.
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if (error.code !== "ESRCH") throw error;
        }
      }
      for (const sig of ["SIGINT", "SIGTERM"]) process.off(sig, interrupt);
      if (failed) console.log(`Smoke artifacts kept at ${home}`);
      else rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
  return failed || stop.signal.aborted ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("Usage: node desktop/release-smoke.mjs [--app PATH]\nPATH overrides the packaged macOS app executable.");
  } else if (args.length && !(args.length === 2 && args[0] === "--app" && args[1] && !args[1].startsWith("--"))) {
    console.error("Usage: node desktop/release-smoke.mjs [--app PATH]");
    process.exitCode = 2;
  } else {
    const binary = args.length ? resolve(args[1]) : join(packagedApp, "Contents", "MacOS", "Action Board");
    try {
      process.exitCode = await runSmoke(binary);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
