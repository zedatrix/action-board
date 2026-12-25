// Screenshots the Tier 3 author filter on the live board: all authors, then one author picked.
import puppeteer from "puppeteer-core";
const out = process.argv[2] ?? "/tmp/tier3-author";
const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--no-first-run"] });
try {
  const p = await b.newPage(); await p.setViewport({ width: 1700, height: 1100, deviceScaleFactor: 1 });
  await p.goto("http://grok.board:8085/#prs/tier3", { waitUntil: "load" });
  await p.waitForSelector(".tier3-authors button", { timeout: 15000 });
  const state = () => p.evaluate(() => ({
    heading: document.querySelector('[data-section="tier3"] h3')?.textContent,
    authors: [...document.querySelectorAll(".tier3-authors button")].map((x) => `${x.textContent}${x.getAttribute("aria-pressed") === "true" ? "*" : ""}`),
    rowAuthors: [...document.querySelectorAll("[data-tier3-pr]")].map((r) => r.cells[1].textContent),
    ready: document.querySelectorAll("[data-tier3-pr].tier3-ready").length,
  }));
  console.log("ALL", JSON.stringify(await state()));
  await p.screenshot({ path: `${out}-all.png` });
  const counts = await p.evaluate(() => [...document.querySelectorAll("[data-tier3-pr]")].map((r) => r.cells[1].textContent));
  const pick = process.env.AUTHOR ?? counts.sort((a, b) => counts.filter((x) => x === b).length - counts.filter((x) => x === a).length)[0];
  await p.evaluate((a) => [...document.querySelectorAll(".tier3-authors button")].find((x) => x.textContent === a).click(), pick);
  await new Promise((r) => setTimeout(r, 500));
  console.log("ONE", JSON.stringify(await state()));
  await p.screenshot({ path: `${out}-one.png` });
} finally { await b.close(); }
