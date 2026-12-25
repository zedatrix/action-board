import type { IncomingMessage, ServerResponse } from "node:http";

export const USAGE_ROUTE: "/__ab/usage";
export function createUsageHandler(options: {
  file?: string;
  allowHost: (host: string | undefined) => boolean;
  allowOrigin: (origin: string) => boolean;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
