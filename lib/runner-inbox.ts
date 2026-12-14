import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config";
import { isOwner } from "./tenant";
import type { InboxItem } from "./store";

const inboxDir = path.join(DATA_DIR, "inbox");
const claimedDir = path.join(inboxDir, "claimed");

export function pushInbox(item: InboxItem) {
  if (!isOwner()) throw new Error("Coding agents are only available on the owner's account");
  fs.mkdirSync(inboxDir, { recursive: true });
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
  fs.writeFileSync(path.join(inboxDir, `${name}.tmp`), JSON.stringify({ ...item, eventId: item.eventId ?? name.slice(0, -5) }));
  fs.renameSync(path.join(inboxDir, `${name}.tmp`), path.join(inboxDir, name));
}

const failedDir = path.join(inboxDir, "failed");
const retries = new Map<string, { attempts: number; after: number }>();

export function failedRequests() {
  if (!isOwner() || !fs.existsSync(failedDir)) return [];
  return fs
    .readdirSync(failedDir)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

export function retryRequest(name: string) {
  if (!failedRequests().includes(name)) throw new Error("Request unavailable");
  fs.renameSync(path.join(failedDir, name), path.join(inboxDir, name));
}

type Claim = { item: InboxItem; ack(): void; retry(): void };

// Only the runner claims work. Claimed files survive restarts, including during backoff.
export function claimInbox(): Claim[] {
  if (!isOwner()) return [];
  fs.mkdirSync(claimedDir, { recursive: true });
  for (const f of fs.readdirSync(inboxDir).filter((f) => f.endsWith(".json"))) {
    fs.renameSync(path.join(inboxDir, f), path.join(claimedDir, f));
  }
  const out: Claim[] = [];
  for (const f of fs
    .readdirSync(claimedDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const file = path.join(claimedDir, f);
    const prev = retries.get(f);
    if (prev && prev.after > Date.now()) continue;
    const ack = () => {
      fs.rmSync(file, { force: true });
      retries.delete(f);
    };
    const quarantine = () => {
      fs.mkdirSync(failedDir, { recursive: true });
      fs.renameSync(file, path.join(failedDir, f));
      retries.delete(f);
    };
    const retry = () => {
      const attempts = (prev?.attempts ?? 0) + 1;
      if (attempts >= 6) return quarantine();
      retries.set(f, { attempts, after: Date.now() + 1000 * 2 ** attempts });
    };
    try {
      const item = JSON.parse(fs.readFileSync(file, "utf8"));
      if (
        !item ||
        ![
          "resume-saved",
          "sync",
          "create",
          "reply",
          "room-create",
          "room-cancel",
          "cancel",
          "return",
          "keep",
          "complete",
          "archive",
          "skill-install",
        ].includes(item.kind)
      ) {
        quarantine();
        continue;
      }
      if (
        (item.kind === "create" && (!item.chat?.id || !item.chat?.agent || typeof item.chat.prompt !== "string")) ||
        (item.kind === "room-create" && (!item.room?.id || !Array.isArray(item.room.agents))) ||
        (item.kind === "reply" && (!item.jobId || typeof item.prompt !== "string"))
      ) {
        quarantine();
        continue;
      }
      out.push({ item, ack, retry });
    } catch (error) {
      if (error instanceof SyntaxError) quarantine();
      else retry();
    }
  }
  return out;
}
