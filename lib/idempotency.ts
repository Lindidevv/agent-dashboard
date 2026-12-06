import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./tenant";

// Idempotency for writes the phone may send twice (a retry after a dropped connection): the first answer
// is kept for a day under the request id the page made, and a repeat gets that same answer back
// instead of doing the work again.

const KEEP_MS = 24 * 3600_000;
const ID = /^[A-Za-z0-9_-]{8,80}$/;
export const validRequestId = (id: unknown): id is string => typeof id === "string" && ID.test(id);
const dir = (scope: string) => path.join(dataDir(), "idempotency", scope);

export function remembered<T = unknown>(scope: string, id: string): T | null {
  if (!ID.test(id)) return null;
  try {
    const f = path.join(dir(scope), `${id}.json`);
    if (Date.now() - fs.statSync(f).mtimeMs > KEEP_MS) return null;
    return JSON.parse(fs.readFileSync(f, "utf8")) as T;
  } catch {
    return null;
  }
}

export function remember(scope: string, id: string, value: unknown) {
  if (!ID.test(id)) return;
  const d = dir(scope);
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, `${id}.json`);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(value));
  fs.renameSync(`${f}.tmp`, f);
  // Old answers are cleared now and then.
  if (Math.random() < 0.05)
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      try {
        if (Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { force: true });
      } catch {
        /* gone */
      }
    }
}
