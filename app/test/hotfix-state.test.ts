import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { Duplex } from "node:stream";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { HOTFIX_STATE_FILE, readHotfixState, updateHotfixState } from "../server/hotfixState.mjs";
import { HOTFIX_STATE_ROUTE, hotfixStateHandler } from "../vite.config";

const orphan = "https://github.com/rowshr/rows-frontend/pull/42";
let dir: string;
let file: string;
let vite: ViteDevServer | undefined;

beforeEach(() => {
  dir = mkdtempSync(fileURLToPath(new URL("../node_modules/.hotfix-state-test-", import.meta.url)));
  file = join(dir, HOTFIX_STATE_FILE);
});

afterEach(async () => {
  await vite?.close();
  vite = undefined;
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("hotfix state file", () => {
  it("persists done, dismissed and restored keys with timestamps and owner-only permissions", () => {
    const now = new Date("2026-11-30T10:00:00Z");
    const empty = { done: {}, dismissed: {} };
    expect(readHotfixState(file)).toEqual(empty);
    updateHotfixState(file, "ROWS-101", "done", now);
    const firstFile = lstatSync(file);
    expect(firstFile.mode & 0o777).toBe(0o600);
    expect(readHotfixState(file)).toEqual({ done: { "ROWS-101": now.toISOString() }, dismissed: {} });
    updateHotfixState(file, orphan, "dismiss", now);
    expect(lstatSync(file).ino).not.toBe(firstFile.ino);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      done: { "ROWS-101": now.toISOString() }, dismissed: { [orphan]: now.toISOString() },
    });
    updateHotfixState(file, "ROWS-101", "dismiss", now);
    expect(readHotfixState(file)).toEqual({ done: {}, dismissed: { "ROWS-101": now.toISOString(), [orphan]: now.toISOString() } });
    updateHotfixState(file, "ROWS-101", "restore");
    updateHotfixState(file, orphan, "restore");
    expect(readHotfixState(file)).toEqual(empty);
    expect(readdirSync(dir)).toEqual([HOTFIX_STATE_FILE]);
  });

  it("reads corrupt state as empty and accepts later writes", () => {
    for (const content of ["{bad json", '{"done":{"ROWS-1":"invalid time"},"dismissed":{}}']) {
      writeFileSync(file, content);
      expect(readHotfixState(file)).toEqual({ done: {}, dismissed: {} });
    }
    updateHotfixState(file, "ROWS-101", "done");
    expect(Object.keys(readHotfixState(file).done)).toEqual(["ROWS-101"]);
  });
});

describe("hotfix state route", () => {
  async function send(method: string, body = "", headers: Record<string, string> = {}, path = HOTFIX_STATE_ROUTE) {
    const server = createServer(vite?.middlewares ?? hotfixStateHandler(file));
    const response = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const socket = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, done) {
          chunks.push(chunk);
          done();
        },
      });
      socket.once("error", reject);
      socket.once("finish", () => resolve(Buffer.concat(chunks).toString("utf8")));
      server.emit("connection", socket);
      const fields = { Host: "localhost", Connection: "close", "Content-Length": Buffer.byteLength(body), ...headers };
      const lines = Object.entries(fields).map(([name, value]) => `${name}: ${value}`);
      socket.push([`${method} ${path} HTTP/1.1`, ...lines, "", body].join("\r\n"));
    });
    const separator = response.indexOf("\r\n\r\n");
    const head = response.slice(0, separator);
    const text = response.slice(separator + 4);
    return { status: Number(response.split(" ")[1]), cache: /^Cache-Control: (.+)\r?$/im.exec(head)?.[1], text };
  }

  async function jsonRequest(method: string, body?: string, headers?: Record<string, string>) {
    const { status, cache, text } = await send(method, body, headers);
    return { status, cache, body: JSON.parse(text) };
  }

  const json = { "Content-Type": "application/json", Origin: "http://localhost:8085" };
  const post = (key: string, action: string) => jsonRequest("POST", JSON.stringify({ key, action }), json);

  it("serves no-store state, accepts done/dismiss/restore, and makes no outbound fetches", async () => {
    const outbound = vi.fn(() => Promise.reject(new Error("No outbound network")));
    vi.stubGlobal("fetch", outbound);
    expect(await jsonRequest("GET")).toEqual({ status: 200, cache: "no-store", body: { done: [], dismissed: [] } });
    expect((await post("rows-101", "done")).body).toEqual({ ok: true, done: ["ROWS-101"], dismissed: [] });
    expect((await post("https://github.com/ROWSHR/rows-frontend/pull/42/#comment", "dismiss")).body)
      .toEqual({ ok: true, done: ["ROWS-101"], dismissed: [orphan] });
    expect((await jsonRequest("GET")).body).toEqual({ done: ["ROWS-101"], dismissed: [orphan] });
    expect((await post("ROWS-101", "restore")).body).toEqual({ ok: true, done: [], dismissed: [orphan] });
    expect(outbound).not.toHaveBeenCalled();
  });

  it("mounts the state route and blocks direct access to the state file and temp files", async () => {
    expect(HOTFIX_STATE_ROUTE).toBe("/__ab/hotfix/state");
    vite = await createViteServer({
      configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
      root: dir,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false, watch: null },
    });
    expect((await post("ROWS-111", "done")).status).toBe(200);
    const tmp = `${HOTFIX_STATE_FILE}.sample.tmp`;
    writeFileSync(join(dir, tmp), "{}");
    for (const path of [`/${HOTFIX_STATE_FILE}`, `/@fs${file}`, `/${tmp}`]) {
      expect((await send("GET", "", {}, path)).status).toBe(403);
    }
  });

  it("rejects bad methods, nonlocal requests, and invalid bodies", async () => {
    expect((await jsonRequest("DELETE")).status).toBe(405);
    expect((await jsonRequest("GET", undefined, { Host: "remote.test" })).status).toBe(403);
    expect((await jsonRequest("GET", undefined, { Origin: "https://remote.test" })).status).toBe(403);
    expect((await jsonRequest("POST", "{}", { ...json, Origin: "null" })).status).toBe(403);
    expect((await jsonRequest("POST", "{}")).status).toBe(415);
    for (const body of [
      "{", "null", "[]", JSON.stringify({ key: "ROWS-101", action: "drop" }),
      JSON.stringify({ key: "ROWS-101", action: "done", extra: true }),
      JSON.stringify({ key: "https://github.com/ROWSHR/crm/pull/1", action: "done" }),
      JSON.stringify({ key: "not a key", action: "done" }),
      JSON.stringify({ key: "ROWS-101", action: "done" }).padEnd(8193),
    ]) {
      expect(await jsonRequest("POST", body, { ...json, "Content-Length": String(Buffer.byteLength(body)) }))
        .toMatchObject({ status: 400, body: { ok: false } });
    }
    expect((await jsonRequest("GET")).body).toEqual({ done: [], dismissed: [] });
  });
});
