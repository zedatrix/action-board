import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { SETTINGS, SETTINGS_FILE, getSetting, saveSetting } from "../server/settings.mjs";
import { SETTINGS_ROUTE, settingsHandler } from "../vite.config";

const key = "LINEAR_API_KEY";
const envSecret = "lin_api_environment_secret";
const env = { [key]: envSecret };
const nonSecret = { key: "BOARD_TITLE", label: "Board title", description: "Title of the board.", secret: false };
const registry = [...SETTINGS, nonSecret];
const origin = "http://grok.board:8085";
const json = { Origin: origin, "Content-Type": "application/json; charset=utf-8" };
let dir: string;
let file: string;
let server: Server;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ab-settings-route-"));
  file = join(dir, SETTINGS_FILE);
  const handler = settingsHandler({ file, env, registry });
  server = createServer((req, res) => void handler(req, res));
});
afterEach(() => rmSync(file, { force: true }));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Run requests through Node's HTTP parser without binding a port in the sandbox.
function request(http: Server, method: string, path: string, headers?: Record<string, string>, body = "") {
  return new Promise<string>((resolve, reject) => {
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
    http.emit("connection", socket);
    const fields = { Host: "localhost", Connection: "close", "Content-Length": Buffer.byteLength(body), ...headers };
    const lines = Object.entries(fields).map(([name, value]) => `${name}: ${value}`);
    socket.push([`${method} ${path} HTTP/1.1`, ...lines, "", body].join("\r\n"));
  });
}

async function send(method: string, headers?: Record<string, string>, body?: string) {
  const response = await request(server, method, SETTINGS_ROUTE, headers, body);
  const separator = response.indexOf("\r\n\r\n");
  const text = response.slice(separator + 4);
  expect(response.slice(0, separator)).toMatch(/^Cache-Control: no-store\r?$/im);
  expect(text).not.toContain(envSecret);
  return { status: Number(response.split(" ")[1]), body: JSON.parse(text), text };
}

describe(SETTINGS_ROUTE, () => {
  it("masks secrets on GET and after save, replace and clear", async () => {
    expect(SETTINGS_ROUTE).toBe("/__ab/settings");
    expect(await send("GET")).toMatchObject({
      status: 200,
      body: { ok: true, settings: [{ ...SETTINGS[0], set: true, source: "env" }, { ...nonSecret, set: false, source: null }] },
    });
    for (const value of ["lin_api_first_saved", "lin_api_replaced"]) {
      const saved = await send("POST", json, JSON.stringify({ key, value }));
      expect(saved).toMatchObject({ status: 200, body: { ok: true, settings: [expect.objectContaining({ key, set: true, source: "settings" }), expect.anything()] } });
      expect(saved.text).not.toContain(value);
      const got = await send("GET", { Origin: origin });
      expect(got.body).toEqual(saved.body);
      expect(got.text).not.toContain(value);
      expect(getSetting(key, { file, env })).toBe(value);
    }
    const cleared = await send("DELETE", json, JSON.stringify({ key }));
    expect(cleared).toMatchObject({ status: 200, body: { ok: true, settings: [expect.objectContaining({ key, set: true, source: "env" }), expect.anything()] } });
    expect(cleared.text).not.toContain("lin_api_replaced");
    expect(getSetting(key, { file, env: {} })).toBeUndefined();
  });

  it("serves and updates an injected non-secret setting", async () => {
    const saved = await send("POST", json, JSON.stringify({ key: nonSecret.key, value: "  Action Board  " }));
    expect(saved).toMatchObject({ status: 200, body: { ok: true, settings: [expect.anything(), { ...nonSecret, set: true, source: "settings", value: "Action Board" }] } });
    expect((await send("GET")).body).toEqual(saved.body);
    expect(await send("DELETE", json, JSON.stringify({ key: nonSecret.key }))).toMatchObject({
      status: 200, body: { ok: true, settings: [expect.anything(), { ...nonSecret, set: false, source: null }] },
    });
  });

  it("requires a local Host and Origin on writes, and checks Origin when supplied on GET", async () => {
    saveSetting(file, key, "existing-secret");
    for (const method of ["POST", "DELETE"]) {
      const body = JSON.stringify({ key, value: "untrusted-secret" });
      for (const headers of [{ ...json, Host: "grok.board.evil.example" }, { ...json, Origin: "https://evil.example" }, { "Content-Type": "application/json" }]) {
        expect(await send(method, headers, body)).toMatchObject({ status: 403, body: { ok: false } });
      }
    }
    expect((await send("GET", { Host: "evil.example" })).status).toBe(403);
    expect((await send("GET", { Origin: "null" })).status).toBe(403);
    expect(getSetting(key, { file, env })).toBe("existing-secret");
  });

  it("rejects unsupported methods, non-JSON, invalid values and bodies over 8 KB", async () => {
    expect((await send("PUT", json, "{}")).status).toBe(405);
    expect((await send("POST", { Origin: origin }, "{}")).status).toBe(415);
    expect((await send("DELETE", { Origin: origin, "Content-Type": "application/jsonp" }, "{}")).status).toBe(415);
    const value = "invalid-secret";
    for (const body of [
      `{"value":"${value}"`,
      JSON.stringify({ key: "UNKNOWN", value }),
      JSON.stringify({ key, value: `${value}\n` }),
      JSON.stringify({ key, value, padding: "é".repeat(4096) }),
      "null",
    ]) {
      const result = await send("POST", json, body);
      expect(result).toMatchObject({ status: 400, body: { ok: false, error: expect.any(String) } });
      expect(result.text).not.toContain(value);
    }
    expect((await send("DELETE", json, '{"key":"UNKNOWN"}')).status).toBe(400);
    expect(getSetting(key, { file, env: {} })).toBeUndefined();
  });

  it("mounts the route in Vite and blocks serving the settings file and temp file", async () => {
    const secret = "lin_api_vite_smoke_secret";
    const server = await createViteServer({
      configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
      root: dir,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false, watch: null },
    });
    try {
      const http = createServer(server.middlewares);
      const saved = await request(http, "POST", SETTINGS_ROUTE, json, JSON.stringify({ key, value: secret }));
      expect(saved).toMatch(/^HTTP\/1\.1 200 /);
      expect(saved).not.toContain(secret);
      expect(getSetting(key, { file, env: {} })).toBe(secret);

      const tmp = `${SETTINGS_FILE}.sample.tmp`;
      writeFileSync(join(dir, tmp), secret, { mode: 0o600 });
      for (const path of [`/${SETTINGS_FILE}`, `/${SETTINGS_FILE}?import&raw`, `/@fs${file}`, `/${tmp}`]) {
        const response = await request(http, "GET", path);
        expect(response).toMatch(/^HTTP\/1\.1 403 /);
        expect(response).not.toContain(secret);
      }
    } finally {
      await server.close();
    }
  });
});
