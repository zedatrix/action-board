import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse, type IncomingHttpHeaders } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USAGE_ROUTE, createUsageHandler } from "../server/usage.mjs";

const origin = "http://localhost:8085";
let dir: string;
let file: string;
let handler: ReturnType<typeof createUsageHandler>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ab-usage-"));
  file = join(dir, "usage.json");
  handler = createUsageHandler({
    file,
    allowHost: (host) => host === "localhost:8085",
    allowOrigin: (value) => value === origin,
  });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function send(method = "GET", headers: IncomingHttpHeaders = {}) {
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = "/";
  req.headers = { host: "localhost:8085", origin, ...headers };
  const res = new ServerResponse(req);
  const end = vi.spyOn(res, "end").mockImplementation(() => res);
  await handler(req, res);
  return { status: res.statusCode, body: JSON.parse(String(end.mock.calls[0][0])), cache: res.getHeader("Cache-Control") };
}

describe(USAGE_ROUTE, () => {
  it("reads snapshots from disk on each request with no-store", async () => {
    expect(USAGE_ROUTE).toBe("/__ab/usage");
    const first = { snapshots: [], generated_at: "2026-12-07T12:22:18-05:00" };
    writeFileSync(file, JSON.stringify(first));
    expect(await send()).toEqual({ status: 200, body: first, cache: "no-store" });
    const next = { snapshots: [{ taken_at: first.generated_at }] };
    writeFileSync(file, JSON.stringify(next));
    expect((await send()).body).toEqual(next);
  });

  it("returns an empty history when the file is missing", async () => {
    expect(await send()).toMatchObject({ status: 200, body: { snapshots: [] } });
  });

  it("returns 502 for bad JSON or a missing snapshots array", async () => {
    for (const invalid of ["{bad json", '{"snapshots":null}']) {
      writeFileSync(file, invalid);
      expect(await send()).toMatchObject({ status: 502, body: { error: expect.any(String) } });
    }
  });

  it("rejects foreign hosts and origins and allows GET only", async () => {
    expect((await send("GET", { host: "foreign.example" })).status).toBe(403);
    expect((await send("GET", { origin: "https://foreign.example" })).status).toBe(403);
    expect((await send("POST")).status).toBe(405);
  });
});
