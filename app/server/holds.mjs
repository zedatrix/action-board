import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const HOLDS_ROUTE = "/__ab/holds";

export function createHoldsHandler({
  apiBase = process.env.ACTION_BOARD_HOLDS_API || "https://fleet-holds-api.rowsone.workers.dev",
  tokenFile = process.env.ACTION_BOARD_HOLDS_TOKEN_FILE || join(homedir(), ".config/fleet-holds/token"),
  fetchImpl = fetch,
  allowHost,
  allowOrigin,
}) {
  return async (req, res) => {
    const reply = (status, body) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(body);
    };
    const fail = (status, error) => reply(status, JSON.stringify({ error }));
    const { method, headers } = req;
    if (!allowHost(headers.host) || (headers.origin !== undefined && !allowOrigin(headers.origin))) {
      return fail(403, "Local requests only.");
    }
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return fail(405, "Method not allowed.");
    }
    const path = req.url?.split("?")[0];
    const id = method === "POST" ? path?.match(/^\/(\d+)\/lift$/)?.[1] : undefined;
    if (method === "GET" ? path !== "/" && path !== "" : !id) return fail(404, "Route not found.");

    let token;
    try {
      token = (await readFile(tokenFile, "utf8")).trim();
    } catch {
      return fail(502, "Could not read the holds API token.");
    }
    if (!token) return fail(502, "The holds API token is empty.");

    try {
      const upstream = await fetchImpl(`${apiBase.replace(/\/$/, "")}${id ? `/holds/${id}/lift` : "/holds?status=active"}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(id && { "Content-Type": "application/json" }) },
        redirect: "manual",
        body: id ? JSON.stringify({ lifted_by: "ethan", lift_source: "board_tap" }) : undefined,
      });
      if (method === "GET" && !upstream.ok) return fail(502, `Holds API returned HTTP ${upstream.status}.`);
      const body = await upstream.json();
      if (method === "GET" && !Array.isArray(body?.holds)) return fail(502, "Invalid holds API response.");
      const json = JSON.stringify(body);
      // Treat a credential echoed by the upstream as a failed response.
      if (json.includes(JSON.stringify(token).slice(1, -1))) return fail(502, "Invalid holds API response.");
      return reply(method === "GET" ? 200 : upstream.status, json);
    } catch {
      return fail(502, "Could not reach the holds API or read its response.");
    }
  };
}
