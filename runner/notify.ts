import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import webpush, { type PushSubscription } from "web-push";
import { listNotices, NOTICES_DIR, PUSH_SUBJECT, readSubscriptions, SUBS_FILE, vapidKeys, type Notice } from "../lib/notifications";
import { dataDir, perTenant, userTz } from "../lib/tenant";

// Runner side of the notification center: creates notices (deduped by key), sends phone pushes within
// the daily cap, and keeps the subscription list (dead ones are pruned on 404/410).
// 2026-12-05: a push that couldn't go out (cap hit, no subscription yet, push service down) is retried
// for a few hours instead of being lost; the cap is counted from a sent log on Lind's own day; every
// push request has a timeout, so one slow push service can't hold the coach up.

const DAILY_PUSH_CAP = 6;
// The Coach follows Lind's own blocks, tasks and events (v5), so it gets its own, larger allowance.
const COACH_PUSH_CAP = 60;
const PUSH_TIMEOUT_MS = 15_000;
const RETRY_FOR_MS = 6 * 3600_000;
const MAX_TRIES = 6;
const log = (...a: unknown[]) => console.log(new Date().toISOString(), "notify:", ...a);

type Stored = Notice & { pushTries?: number; lastTry?: string };

function writeAtomic(file: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, body);
  fs.renameSync(`${file}.tmp`, file);
}

export function saveSubscription(sub: PushSubscription) {
  const subs = readSubscriptions().filter((s) => s.endpoint !== sub.endpoint);
  writeAtomic(SUBS_FILE(), JSON.stringify([...subs, sub].slice(-10)));
}

export function removeSubscription(endpoint: string) {
  writeAtomic(SUBS_FILE(), JSON.stringify(readSubscriptions().filter((s) => s.endpoint !== endpoint)));
}

// Lind's own calendar day, not UTC: the cap resets at his midnight.
export function localDay(at = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: userTz() || "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

const SENT_FILE = () => path.join(dataDir(), "push", "sent.json");
type Sent = { day: string; coach: number; other: number };
function readSent(): Sent {
  const day = localDay();
  try {
    const s = JSON.parse(fs.readFileSync(SENT_FILE(), "utf8")) as Partial<Sent>;
    if (s?.day === day) return { day, coach: Number(s.coach) || 0, other: Number(s.other) || 0 };
  } catch {
    /* none yet */
  }
  return { day, coach: 0, other: 0 };
}
export function pushedToday(coach: boolean): number {
  const s = readSent();
  return coach ? s.coach : s.other;
}
function countSent(coach: boolean) {
  const s = readSent();
  if (coach) s.coach++;
  else s.other++;
  writeAtomic(SENT_FILE(), JSON.stringify(s));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendOne(sub: PushSubscription, payload: string, n: Notice, keys: { publicKey: string; privateKey: string }): Promise<"ok" | "gone" | "failed"> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await webpush.sendNotification(sub, payload, {
        vapidDetails: { subject: PUSH_SUBJECT, ...keys },
        TTL: n.retry === false ? 60 : n.expiresAt ? Math.max(60, Math.round((new Date(n.expiresAt).getTime() - Date.now()) / 1000)) : 6 * 3600,
        urgency: n.priority === 3 ? "high" : "normal",
        topic: n.key.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
        timeout: PUSH_TIMEOUT_MS,
      });
      return "ok";
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) return "gone";
      log("push failed", code ?? (e instanceof Error ? e.message : e));
      const retryable = code === undefined || code === 429 || code >= 500;
      if (!retryable) return "failed";
      if (attempt === 0) await sleep(2000);
    }
  }
  return "failed";
}

async function push(n: Notice): Promise<boolean> {
  const subs = readSubscriptions();
  if (!subs.length) return false;
  const keys = await vapidKeys();
  const payload = JSON.stringify({ title: n.push?.title ?? "Agentic OS", body: n.push?.body ?? "Something needs you — open to see.", href: n.href, tag: n.key });
  const results = await Promise.all(subs.map((sub) => sendOne(sub, payload, n, keys).catch(() => "failed" as const)));
  results.forEach((r, i) => {
    if (r === "gone") removeSubscription(subs[i].endpoint);
  });
  return results.includes("ok");
}

const capOk = (n: Notice) => {
  const coach = n.kind === "coach";
  return n.priority === 3 || pushedToday(coach) < (coach ? COACH_PUSH_CAP : DAILY_PUSH_CAP);
};

async function tryPush(file: string, notice: Stored): Promise<boolean> {
  if (notice.priority < 2 || !capOk(notice) || !readSubscriptions().length) return false;
  notice.pushTries = (notice.pushTries ?? 0) + 1;
  notice.lastTry = new Date().toISOString();
  const ok = await push(notice).catch(() => false);
  if (ok) {
    notice.pushedAt = new Date().toISOString();
    countSent(notice.kind === "coach");
  }
  writeAtomic(file, JSON.stringify(notice, null, 2));
  return ok;
}

// One live notice per key: a second notify() with the same key while the first is live does nothing.
export async function notify(n: Omit<Notice, "id" | "createdAt" | "pushedAt">): Promise<Notice | null> {
  if (listNotices().some((x) => x.key === n.key)) return null;
  const notice: Stored = { ...n, id: `${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`, createdAt: new Date().toISOString() };
  const file = path.join(NOTICES_DIR(), `${notice.id}.json`);
  writeAtomic(file, JSON.stringify(notice, null, 2));
  await tryPush(file, notice);
  return notice;
}

// Pushes that didn't go out are tried again (every 10 minutes, up to 6 times, for 6 hours) while the
// notice is still live: the phone had no subscription yet, the cap was full, or the push service failed.
export async function retryUnsent(now = Date.now()): Promise<number> {
  if (!readSubscriptions().length) return 0;
  let sent = 0;
  for (const n of listNotices() as Stored[]) {
    if (n.retry === false || n.pushedAt || n.priority < 2) continue;
    if (now - Date.parse(n.createdAt) > RETRY_FOR_MS) continue;
    if ((n.pushTries ?? 0) >= MAX_TRIES) continue;
    if (n.lastTry && now - Date.parse(n.lastTry) < 10 * 60_000) continue;
    if (await tryPush(path.join(NOTICES_DIR(), `${n.id}.json`), n)) sent++;
  }
  return sent;
}

// Expired notices are cleared once a day.
const swept = perTenant(() => ({ day: "" })); // per account: one module-level flag swept only the first
export function sweepNotices() {
  const day = new Date().toISOString().slice(0, 10);
  if (swept().day === day) return;
  swept().day = day;
  const live = new Set(listNotices().map((n) => n.id));
  try {
    for (const f of fs.readdirSync(NOTICES_DIR())) if (f.endsWith(".json") && !live.has(f.slice(0, -5))) fs.rmSync(path.join(NOTICES_DIR(), f), { force: true });
  } catch {
    /* none yet */
  }
}
