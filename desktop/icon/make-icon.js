// Builds icon.icns from action-board-icon.svg: headless Chrome renders the 1024px master PNG,
// sips makes every iconset size, iconutil packs the icns. Run with `npm run icon`.
// Also writes the web favicons to app/public: favicon.svg (the squircle cropped out of the same
// art, no margin or shadow), favicon-32.png and apple-touch-icon.png (180px, opaque --bg).
// macOS only; needs Google Chrome in /Applications.
//
// Palette (app/src/styles.css :root), used in action-board-icon.svg:
//   --bg #08080f        apple-touch-icon background
//   --header #0b0b14    squircle gradient, top-left
//   --surface-2 #1b1b2a squircle gradient middle; board columns
//   #4c1b56             squircle gradient, bottom-right (--ink + 28% --fuchsia)
//   --cobalt #4f7cff, --fuchsia #f24bff  glow behind the board; board cards (cobalt at 30%)
//   --border #2c2c44    board strokes
//   --text #f6f5fb      ghost; check mark
//   --muted #b4b2c4     ghost's lavender underside (#d5d3df, halfway --text to --muted)
//   --ink #0b0814       eyes; badge ring
//   --grad #4f7cff -> #f24bff (90deg)  check badge
//   --side #06060c      drop shadows
//   (--surface #13131e is not used.)
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const svg = path.join(__dirname, "action-board-icon.svg");
const master = path.join(__dirname, "action-board-1024.png");
const iconset = path.join(__dirname, "ActionBoard.iconset");
const icns = path.join(__dirname, "icon.icns");
const publicDir = path.join(__dirname, "..", "..", "app", "public");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ab-icon-"));

function render(file, size, out, background = "00000000") {
  execFileSync(CHROME, [
    "--headless",
    "--disable-gpu",
    "--hide-scrollbars",
    `--default-background-color=${background}`,
    `--user-data-dir=${path.join(tmp, "chrome")}`,
    `--window-size=${size},${size}`,
    `--screenshot=${out}`,
    "file://" + file,
  ], { stdio: "ignore" });
}

function replaceOnce(text, from, to) {
  if (!text.includes(from)) throw new Error(`favicon: "${from}" not found in ${path.basename(svg)}`);
  return text.replace(from, to);
}

const resize = (px, src, out) => execFileSync("sips", ["-z", String(px), String(px), src, "--out", out], { stdio: "ignore" });

try {
  // A malformed SVG still "renders" (Chrome screenshots its XML error page), so check it first.
  execFileSync("xmllint", ["--noout", svg]);
  render(svg, 1024, master);
  const alpha = execFileSync("sips", ["-g", "hasAlpha", master], { encoding: "utf8" });
  if (!/hasAlpha: yes/.test(alpha)) throw new Error("master PNG has no alpha channel");

  fs.rmSync(iconset, { recursive: true, force: true });
  fs.mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale;
      const out = path.join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`);
      if (px === 1024) fs.copyFileSync(master, out);
      else resize(px, master, out);
    }
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", icns]);
  console.log(`wrote ${path.relative(process.cwd(), icns)} (${fs.readdirSync(iconset).length} iconset sizes)`);

  // Favicon: crop the viewBox to the 824px squircle and drop its drop shadow.
  let fav = fs.readFileSync(svg, "utf8");
  fav = replaceOnce(fav, 'width="1024" height="1024" viewBox="0 0 1024 1024"', 'width="824" height="824" viewBox="100 100 824 824"');
  fav = replaceOnce(fav, ' filter="url(#iconShadow)"', "");
  const favSvg = path.join(publicDir, "favicon.svg");
  fs.writeFileSync(favSvg, fav);
  const fav824 = path.join(tmp, "favicon-824.png");
  render(favSvg, 824, fav824);
  resize(32, fav824, path.join(publicDir, "favicon-32.png"));
  const touch824 = path.join(tmp, "touch-824.png");
  render(favSvg, 824, touch824, "08080fff");
  resize(180, touch824, path.join(publicDir, "apple-touch-icon.png"));
  console.log(`wrote ${path.relative(process.cwd(), publicDir)}/favicon.svg, favicon-32.png, apple-touch-icon.png`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
