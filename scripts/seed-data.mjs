// Copies app/src/data/<name>.example.<ext> to app/src/data/<name>.<ext> when the live file is missing.
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "app", "src", "data");
for (const f of readdirSync(dir)) {
  const m = f.match(/^(.+)\.example\.(ts|json)$/);
  if (!m) continue;
  const live = join(dir, `${m[1]}.${m[2]}`);
  if (!existsSync(live)) {
    copyFileSync(join(dir, f), live);
    console.log(`seeded app/src/data/${m[1]}.${m[2]} from ${f}`);
  }
}
