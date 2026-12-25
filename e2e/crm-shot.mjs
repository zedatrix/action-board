import puppeteer from "puppeteer-core";
// Usage: node crm-shot.mjs <out.png>  (headless Chrome against the running :8085 server, CRM Project tab)
const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--no-first-run"] });
try {
  const p = await b.newPage(); await p.setViewport({ width: Number(process.env.W || 1600), height: 1100 });
  await p.goto("http://127.0.0.1:8085/#crm", { waitUntil: "load" });
  await new Promise((r) => setTimeout(r, 4000));
  const m = await p.evaluate(() => {
    const panel = document.getElementById("panel-crm");
    return { hidden: panel.hidden, tabs: [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent), selected: document.querySelector('[role=tab][aria-selected=true]')?.textContent,
      heading: panel.querySelector("h2")?.textContent, cells: [...panel.querySelectorAll("tbody td")].map((c) => c.textContent), tickets: panel.querySelectorAll(".documents-tickets li").length,
      first: panel.querySelector(".documents-tickets li")?.textContent };
  });
  console.log(JSON.stringify(m));
  await p.screenshot({ path: process.argv[2], fullPage: true });
} finally { await b.close(); }
