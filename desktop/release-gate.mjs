import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const desktop = import.meta.dirname;
const dist = join(desktop, "dist");
export const packagedApp = join(dist, "Action Board-darwin-arm64", "Action Board.app");
const asar = join(packagedApp, "Contents", "Resources", "app.asar");
const stamp = join(dist, "SMOKE-PASS");

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function verifyStamp(stampFile, appAsar, head) {
  let saved;
  try {
    saved = JSON.parse(readFileSync(stampFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("Missing SMOKE-PASS. Run npm run release.");
    if (error instanceof SyntaxError) throw new Error("Invalid SMOKE-PASS. Run npm run release.");
    throw error;
  }
  assert(saved?.head === head, "SMOKE-PASS does not match git HEAD. Run npm run release.");
  assert(saved.sha256 === sha256(appAsar), "SMOKE-PASS does not match app.asar. Run npm run release.");
}

function git(...args) {
  return execFileSync("git", args, { cwd: desktop, encoding: "utf8" }).trim();
}

function run(command, args) {
  execFileSync(command, args, { cwd: desktop, stdio: "inherit" });
}

function release() {
  rmSync(stamp, { force: true });
  const head = git("rev-parse", "HEAD");
  run("npm", ["test"]);
  run("npm", ["--prefix", "../app", "test"]);
  run("npm", ["run", "package"]);
  const hash = sha256(asar);
  run("npm", ["run", "smoke"]);
  assert.equal(git("rev-parse", "HEAD"), head, "Git HEAD changed during the release");
  assert.equal(sha256(asar), hash, "app.asar changed during the smoke");

  const pending = `${stamp}.${process.pid}.tmp`;
  try {
    writeFileSync(pending, JSON.stringify({ head, sha256: hash }) + "\n");
    renameSync(pending, stamp);
  } finally {
    rmSync(pending, { force: true });
  }
  console.log(`Wrote ${stamp}`);
}

function install() {
  verifyStamp(stamp, asar, git("rev-parse", "HEAD"));
  assert.equal(process.platform, "darwin", "Installing the packaged app requires macOS");
  if (git("status", "--porcelain")) console.warn("Warning: installing with a dirty git worktree.");
  const installed = "/Applications/Action Board.app";
  run("/usr/bin/ditto", [packagedApp, installed]);
  run("/usr/bin/osascript", ["-e", `
if application "${installed}" is running then
  tell application "${installed}" to quit
  repeat 50 times
    if application "${installed}" is not running then exit repeat
    delay 0.2
  end repeat
  if application "${installed}" is running then error "Action Board did not quit"
end if`]);
  run("/usr/bin/open", [installed]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const command = process.argv[2];
    if (command === "release") release();
    else if (command === "install") install();
    else throw new Error("Usage: node release-gate.mjs release|install");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
