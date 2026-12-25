import { readFile } from "node:fs/promises";

export const USAGE_ROUTE = "/__ab/usage";

export function createUsageHandler({
  file = process.env.ACTION_BOARD_USAGE_FILE || new URL("../../data/usage.json", import.meta.url),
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
    if (method !== "GET") {
      res.setHeader("Allow", "GET");
      return fail(405, "Method not allowed.");
    }
    const path = req.url?.split("?")[0];
    if (path !== "/" && path !== "") return fail(404, "Route not found.");

    try {
      const json = await readFile(file, "utf8");
      if (!Array.isArray(JSON.parse(json)?.snapshots)) return fail(502, "Invalid usage snapshot file.");
      return reply(200, json);
    } catch (error) {
      if (error.code === "ENOENT") return reply(200, '{"snapshots":[]}');
      return fail(502, "Could not read the usage snapshot file.");
    }
  };
}
