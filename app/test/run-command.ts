import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Capture synchronous child output through files so these tests also work in sandboxes that restrict pipes.
export function runCommand(command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }) {
  const dir = mkdtempSync(join(tmpdir(), "ab-command-"));
  const outPath = join(dir, "stdout");
  const errPath = join(dir, "stderr");
  try {
    const out = openSync(outPath, "w");
    try {
      const err = openSync(errPath, "w");
      try {
        const result = spawnSync(command, args, { ...options, timeout: 10000, stdio: ["ignore", out, err] });
        if (result.error) throw result.error;
        return { status: result.status, out: readFileSync(outPath, "utf8"), err: readFileSync(errPath, "utf8") };
      } finally {
        closeSync(err);
      }
    } finally {
      closeSync(out);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
