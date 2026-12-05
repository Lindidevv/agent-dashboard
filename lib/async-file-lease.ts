import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { dataDir } from "./tenant";


// One owner across runner and web processes. Never hold the synchronous file lock over a request.
// A dead process's lock can be recovered; live processes (including a slow request) keep ownership.
// ttlMs: a lease older than this is taken over even if its process is alive (a hung call must not
// hold the work back forever).
export function tryFileLease(name: string, { ttlMs }: { ttlMs?: number } = {}): (() => void) | null {
  fs.mkdirSync(dataDir(), { recursive: true });
  const lock = path.join(dataDir(), `${name.replace(/[^a-zA-Z0-9.-]/g, "_")}.lock`);
  const token = `${process.pid}:${crypto.randomUUID()}`;
  const mine = `${lock}.${token.replace(":", "-")}`;
  fs.writeFileSync(mine, token);
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.linkSync(mine, lock);
        return () => { try { if (fs.readFileSync(lock, "utf8") === token) fs.rmSync(lock); } catch { /* already released */ } };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        let seen: string;
        try { seen = fs.readFileSync(lock, "utf8"); } catch { return null; }
        const pid = Number(seen.split(":")[0]);
        if (!pid) return null;
        let expired = false;
        try { expired = !!ttlMs && Date.now() - fs.statSync(lock).mtimeMs > ttlMs; } catch { return null; }
        if (!expired) {
          try { process.kill(pid, 0); return null; }
          catch (err) { if ((err as NodeJS.ErrnoException).code !== "ESRCH") return null; }
        }
        const aside = `${mine}.stale`;
        try {
          fs.renameSync(lock, aside);
          if (fs.readFileSync(aside, "utf8") !== seen) {
            try { fs.linkSync(aside, lock); } catch { /* another owner has it */ }
            return null;
          }
        } catch { return null; }
        finally { fs.rmSync(aside, { force: true }); }
      }
    }
    return null;
  } finally { fs.rmSync(mine, { force: true }); }
}

