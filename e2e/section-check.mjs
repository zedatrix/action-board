import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// Bundle the app's classifier so this script can use it on Node 18 as well.
const requireApp = createRequire(new URL("../app/package.json", import.meta.url));
const { build } = createRequire(requireApp.resolve("vite/package.json"))("esbuild");
const { outputFiles: [projectPrsModule] } = await build({
  entryPoints: [fileURLToPath(new URL("../app/src/projectPrs.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { isProjectPr, linkKey, projectPrRows } = await import(`data:text/javascript;base64,${Buffer.from(projectPrsModule.contents).toString("base64")}`);

const DEFAULT_URL = "http://127.0.0.1:8085";
const LINEAR_KEY = "LINEAR_API_KEY";
const LINEAR_UNCONFIGURED = "Linear is not configured (feed.linear.enabled is false; LINEAR_API_KEY missing)";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value) => Array.isArray(value) ? value.length : value ?? 0;
const fail = (section, reason) => ({ section, status: "fail", reason });
const pass = (section, detail) => ({ section, status: "pass", detail });

function hiddenTickets(state) {
  const ids = new Set();
  for (const group of ["hidden", "cleared", "done", "dismissed"]) {
    const entries = state?.[group];
    if (Array.isArray(entries)) {
      for (const id of entries) {
        if (typeof id === "string") ids.add(id);
      }
    } else if (isObject(entries)) {
      for (const id of Object.keys(entries)) ids.add(id);
    }
  }
  return ids;
}

function feedError(error, settings) {
  if (typeof error !== "string") return "error reported";
  let text = error;
  // The endpoint normally sends metadata only. Redact any value supplied by an older or misbehaving server.
  for (const { value } of settings.settings) {
    if (typeof value === "string" && value) text = text.split(value).join("[redacted]");
  }
  return text
    .split(/[\r\n]/, 1)[0]
    .replace(/\b(?:headers?|authorization|(?:set-)?cookie|x-[\w-]+)\b["']?\s*[:=].*$/i, "[redacted]")
    .replace(/\b(?:bearer|basic)\s+\S+/gi, "[redacted]")
    .replace(/\b[A-Z][A-Z0-9_]*\b["']?\s*=.*$/, "[redacted]")
    .replace(/\b(?:[\w-]*[-_ ])?(?:api[-_ ]?key|token|password|secret)\b["']?\s*[:=].*$/i, "[redacted]")
    .replace(/\b(?:lin_api_|gh[pousr]_|github_pat_)[\w-]+/gi, "[redacted]")
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .trim().slice(0, 200) || "error reported";
}

function checkSettings({ settings }) {
  return settings.settings.map(({ key, set, source }) => {
    const name = /^[A-Z][A-Z0-9_]*$/.test(key) ? key : "unknown";
    const label = /^(?:env|process\.env|environment|\.env(?:\.local)?|env\.local|launchd|shell|file|default|none|missing|unset|unknown)$/i.test(source)
      ? source : "unknown";
    return set === true
      ? pass(`settings/${name}`, `${name} is set`)
      : fail(`settings/${name}`, `${name} is not set (source: ${label})`);
  });
}

const projectRows = ({ board, feed }) => projectPrRows({ waiting: [], ...board.glance }, feed);

const sections = [
  {
    section: "board/needs-you", panel: "panel-board", selector: ".needs-you", rows: "article.card",
    source: ({ board }) => board.decisions.filter((decision) => !decision.answer).length,
  },
  {
    section: "board/todos", panel: "panel-board", selector: ".todos", rows: "[data-todo-id]",
    source: ({ todos }) => todos.items.length,
  },
  {
    section: "prs/hotfixes", panel: "panel-prs", selector: 'section[data-section="hotfix"]',
    rows: "[data-hotfix-ticket], [data-hotfix-orphan]",
    source: ({ feed, hotfixState }) => {
      const hidden = hiddenTickets(hotfixState);
      return (feed.hotfix_tickets ?? []).filter(({ id }) => !hidden.has(id)).length;
    },
    error: ({ feed: { linear }, settings }) => {
      const missingKey = settings.settings.some(({ key, set }) => key === LINEAR_KEY && set === false);
      if (linear?.enabled !== true || missingKey) {
        const reason = linear?.enabled !== true ? LINEAR_UNCONFIGURED : "Linear is not configured (LINEAR_API_KEY missing)";
        return linear?.error ? `${reason}. Linear feed error: ${feedError(linear.error, settings)}` : reason;
      }
      if (linear.error) return `Linear feed error: ${feedError(linear.error, settings)}`;
    },
  },
  {
    section: "tier3/reviews", panel: "panel-prs", selector: 'section[data-section="tier3"]',
    rows: "[data-tier3-pr]",
    source: ({ feed }) => (feed.tier3_reviews ?? []).filter(({ ethan }) => ethan === "needed").length,
    error: ({ feed, settings }) => {
      if (feed.tier3_error) return `Tier 3 feed error: ${feedError(feed.tier3_error, settings)}`;
      if (feed.github?.ok === true && !Array.isArray(feed.tier3_reviews)) return "Tier 3 data not loaded yet";
    },
  },
  {
    section: "prs/pull-requests", panel: "panel-prs", selector: 'section[data-section]:not([data-section="tickets"])', rows: "li",
    source: (sources) => {
      const { feed } = sources;
      const elsewhere = new Set([
        ...projectRows(sources).map(({ key }) => key),
        ...(feed.hotfix_tickets ?? []).flatMap(({ prs }) => (prs ?? []).map(({ link }) => linkKey(link))),
        ...(feed.closed_hotfix_pins ?? []).map(linkKey),
      ]);
      return (feed.prs ?? []).filter((pr) => pr.state !== "MERGED" && pr.state !== "CLOSED" &&
        !elsewhere.has(linkKey(pr.link)) && !isProjectPr(pr)).length;
    },
    error: ({ feed: { github }, settings }) => github?.ok !== true || github.error
      ? `GitHub feed error: ${github?.error ? feedError(github.error, settings) : "feed.github.ok is not true"}`
      : undefined,
  },
  {
    section: "prs/tickets", panel: "panel-prs", selector: 'section[data-section="tickets"]', rows: "li",
    source: ({ board }) => count(board.glance.tickets),
  },
  ...["payroll", "documents"].map((project) => ({
    section: `${project}/prs`, panel: `panel-${project}`, selector: `section[data-section="${project}-prs"]`,
    rows: "[data-project-pr]", source: (sources) => projectRows(sources).filter((row) => row.project === project).length,
  })),
  { check: checkSettings },
  { section: "project/payroll-testable", panel: "panel-payroll", selector: "section.testable", rows: "li", heading: true },
  { section: "project/documents-testable", panel: "panel-documents", selector: "section.testable", rows: "li", heading: true },
];

// Each rendered entry is { rows, headingCount? }. A missing entry means the panel or section was absent.
export function evaluateSections(sources, rendered) {
  return sections.flatMap(({ section, source, error, heading, check }) => {
    if (check) return check(sources);
    const reason = error?.(sources);
    if (reason) return fail(section, reason);
    const render = rendered[section];
    if (heading && !render) return { section, status: "skip", detail: "tab not present" };
    const expected = heading ? render.headingCount ?? 0 : source(sources);
    const rows = render?.rows ?? 0;
    if (expected > 0 && !render) return fail(section, "section not rendered");
    if (expected > 0 && rows === 0) return fail(section, `renders empty (0 rendered of ${expected} source rows)`);
    return pass(section, rows === 0 ? "empty source, empty render" : `${rows} rendered, ${expected} source rows`);
  });
}

export function formatResult({ section, status, reason, detail }) {
  return `${status.toUpperCase()} ${section} -- ${reason ?? detail}`;
}

export function exitCode(results) {
  return results.some(({ status }) => status === "fail") ? 1 : 0;
}

const endpoints = {
  feed: (data) => (data.github?.ok !== true || data.github.error || Array.isArray(data.prs))
    && (data.hotfix_tickets == null || Array.isArray(data.hotfix_tickets) && data.hotfix_tickets.every(isObject))
    && (data.tier3_reviews === undefined || Array.isArray(data.tier3_reviews) && data.tier3_reviews.every(isObject)),
  board: (data) => Array.isArray(data.decisions) && data.decisions.every(isObject)
    && (Array.isArray(data.glance?.tickets) || Number.isInteger(data.glance?.tickets) && data.glance.tickets >= 0),
  todos: (data) => Array.isArray(data.items),
  settings: (data) => Array.isArray(data.settings)
    && data.settings.every((entry) => isObject(entry) && typeof entry.key === "string" && typeof entry.set === "boolean"),
};

export async function collectSources(baseUrl, fetchImpl = fetch) {
  async function read(name, valid = () => true) {
    const path = `/__ab/${name}`;
    let response;
    try {
      response = await fetchImpl(new URL(path, baseUrl), { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new Error(`${path} unreachable`);
    }
    if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`${path} returned invalid JSON`);
    }
    if (!isObject(data) || !valid(data)) throw new Error(`${path} returned unexpected JSON`);
    return data;
  }

  const entries = await Promise.all(Object.entries(endpoints).map(async ([name, valid]) => [name, await read(name, valid)]));
  const hotfixState = await read("hotfix/state").catch(() => ({}));
  return { ...Object.fromEntries(entries), hotfixState };
}

async function readPage(page, sources) {
  await page.waitForSelector("[role=tab]", { timeout: 15000 });
  const rendered = {};
  for (const tab of await page.$$("[role=tab]")) {
    const [panel, panelSelector] = await tab.evaluate((el) => {
      const id = el.getAttribute("aria-controls") || `panel-${el.id.replace(/^tab-/, "")}`;
      return [id, `#${CSS.escape(id)}`];
    });
    await tab.click();
    try {
      await page.waitForSelector(panelSelector, { visible: true, timeout: 3000 });
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      continue;
    }
    const checks = sections.filter((definition) => definition.panel === panel);
    const expected = checks.filter(({ source, error }) => source && sources && !error?.(sources) && source(sources) > 0);
    const selectors = checks.map(({ section, selector, rows, heading }) => ({ section, selector, rows, heading }));
    // Give the live feeds time to populate newly mounted tabs before reporting an empty render.
    const deadline = Date.now() + 3000;
    let snapshot;
    do {
      snapshot = await page.$eval(panelSelector, (el, definitions) => {
        const entries = [];
        for (const { section, selector, rows, heading } of definitions) {
          const containers = [...el.querySelectorAll(selector)];
          if (!containers.length) continue;
          const items = new Set(containers.flatMap((container) => [...container.querySelectorAll(rows)]));
          const headingText = heading
            ? containers[0].querySelector(":is(h1,h2,h3,h4,h5,h6) .n")?.textContent : "";
          entries.push([section, {
            // The PR sub-nav keeps each view mounted, even when its wrapper is hidden.
            rows: el.id === "panel-prs" ? items.size
              : [...items].filter((item) => item.getClientRects().length && getComputedStyle(item).visibility === "visible").length,
            headingCount: Number(headingText?.match(/\d+/)?.[0] ?? 0),
          }]);
        }
        return Object.fromEntries(entries);
      }, selectors);
      if (expected.every(({ section }) => snapshot[section]?.rows > 0) || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (true);
    Object.assign(rendered, snapshot);
  }
  return rendered;
}

export async function readRendered(pageOrUrl, sources) {
  if (typeof pageOrUrl !== "string" && !(pageOrUrl instanceof URL)) return readPage(pageOrUrl, sources);
  const { default: puppeteer } = await import("puppeteer-core");
  const executablePath = process.env.CHROME_PATH || (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
  const args = process.getuid?.() === 0 ? ["--no-sandbox"] : [];
  const browser = await puppeteer.launch({ executablePath, headless: true, args });
  try {
    const page = await browser.newPage();
    const response = await page.goto(pageOrUrl.toString(), { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new Error("board page navigation failed");
    return await readPage(page, sources);
  } finally {
    await browser.close();
  }
}

export async function run({ baseUrl = DEFAULT_URL, readRendered: render = readRendered, fetchImpl = fetch, log = console.log } = {}) {
  let sources;
  try {
    sources = await collectSources(baseUrl, fetchImpl);
  } catch (error) {
    log(`section-check: could not read board data (${error.message})`);
    return 2;
  }
  let rendered;
  try {
    rendered = await render(baseUrl, sources);
  } catch {
    log("section-check: could not read the board in Chrome (check Chrome, puppeteer-core, and the board page)");
    return 2;
  }
  const results = evaluateSections(sources, rendered);
  for (const result of results) log(formatResult(result));
  const passed = results.filter(({ status }) => status === "pass").length;
  const failed = results.filter(({ status }) => status === "fail").length;
  log(`section-check: ${passed} passed, ${failed} failed`);
  return exitCode(results);
}

async function main() {
  let baseUrl;
  try {
    const { values } = parseArgs({ options: { url: { type: "string" } } });
    baseUrl = new URL(values.url ?? process.env.AB_URL ?? DEFAULT_URL);
    if (!["http:", "https:"].includes(baseUrl.protocol)) throw new Error();
  } catch {
    console.error("section-check: expected an HTTP(S) board URL. Usage: node e2e/section-check.mjs [--url http://127.0.0.1:8085]");
    process.exitCode = 2;
    return;
  }
  process.exitCode = await run({ baseUrl });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
