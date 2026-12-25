import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse, type IncomingHttpHeaders } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLDS_ROUTE, createHoldsHandler } from "../server/holds.mjs";

const apiBase = "https://holds.example";
const token = "fake-holds-token";
const origin = "http://localhost:8085";
const hold = { id: 7, status: "active" };
let dir: string;
let tokenFile: string;
let handler: ReturnType<typeof createHoldsHandler>;
const fetchImpl = vi.fn<typeof fetch>();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ab-holds-"));
  tokenFile = join(dir, "token");
  writeFileSync(tokenFile, ` ${token}\n`);
  fetchImpl.mockReset();
  handler = createHoldsHandler({
    apiBase, tokenFile, fetchImpl,
    allowHost: (host) => host === "localhost:8085",
    allowOrigin: (value) => value === origin,
  });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function send(method = "GET", path = "/", headers: IncomingHttpHeaders = {}) {
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = path;
  req.headers = { host: "localhost:8085", origin, ...headers };
  const res = new ServerResponse(req);
  const end = vi.spyOn(res, "end").mockImplementation(() => res);
  await handler(req, res);
  const text = String(end.mock.calls[0][0]);
  expect(text).not.toContain(token);
  return { status: res.statusCode, body: JSON.parse(text), text };
}

describe(HOLDS_ROUTE, () => {
  it("forwards the current trimmed token and returns the active holds", async () => {
    fetchImpl.mockImplementation(async () => Response.json({ holds: [hold] }));
    expect(HOLDS_ROUTE).toBe("/__ab/holds");
    expect(await send()).toMatchObject({ status: 200, body: { holds: [hold] } });
    expect(fetchImpl).toHaveBeenLastCalledWith(`${apiBase}/holds?status=active`, expect.objectContaining({
      method: "GET", headers: { Authorization: `Bearer ${token}` },
    }));

    const next = "rotated-holds-token";
    writeFileSync(tokenFile, next);
    expect((await send()).text).not.toContain(next);
    expect(fetchImpl).toHaveBeenLastCalledWith(`${apiBase}/holds?status=active`, expect.objectContaining({
      headers: { Authorization: `Bearer ${next}` },
    }));
  });

  it("returns a generic 502 when the token file is missing", async () => {
    rmSync(tokenFile);
    const result = await send();
    expect(result).toMatchObject({ status: 502, body: { error: expect.any(String) } });
    expect(result.text).not.toContain(tokenFile);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a safe 502 for API failures or an echoed token", async () => {
    fetchImpl.mockRejectedValueOnce(new Error(`network error with ${token}`));
    fetchImpl.mockResolvedValueOnce(Response.json({ error: token }, { status: 401 }));
    fetchImpl.mockResolvedValueOnce(Response.json({ holds: [{ ...hold, quote: token }] }));
    fetchImpl.mockResolvedValueOnce(Response.json({ error: token }, { status: 409 }));
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(502);
    expect((await send("POST", "/7/lift")).status).toBe(502);
  });

  it("sends the server-owned lift JSON and passes through the API status and JSON", async () => {
    const lifted = { hold: { ...hold, status: "lifted", extra: "preserved" } };
    const conflict = { error: "Hold already lifted", hold: lifted.hold };
    fetchImpl.mockResolvedValueOnce(Response.json(lifted));
    fetchImpl.mockResolvedValueOnce(Response.json(conflict, { status: 409 }));
    expect(await send("POST", "/7/lift")).toMatchObject({ status: 200, body: lifted });
    expect(fetchImpl).toHaveBeenLastCalledWith(`${apiBase}/holds/7/lift`, expect.objectContaining({
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ lifted_by: "ethan", lift_source: "board_tap" }),
    }));
    expect(await send("POST", "/7/lift")).toMatchObject({ status: 409, body: conflict });
  });

  it("rejects foreign hosts and origins and non-numeric lift IDs", async () => {
    expect((await send("GET", "/", { host: "evil.example" })).status).toBe(403);
    expect((await send("POST", "/7/lift", { host: "evil.example" })).status).toBe(403);
    expect((await send("GET", "/", { origin: "https://evil.example" })).status).toBe(403);
    expect((await send("POST", "/7/lift", { origin: "https://evil.example" })).status).toBe(403);
    expect((await send("POST", "/seven/lift")).status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
