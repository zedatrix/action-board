import type { IncomingMessage, ServerResponse } from "node:http";

export const HOLDS_ROUTE: "/__ab/holds";
export function createHoldsHandler(options: {
  apiBase?: string;
  tokenFile?: string;
  fetchImpl?: typeof fetch;
  allowHost: (host: string | undefined) => boolean;
  allowOrigin: (origin: string) => boolean;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
