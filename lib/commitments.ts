import fs from "node:fs";
import path from "node:path";
import { addDays } from "./calendar";
import { dataDir } from "./tenant";

// What Lind told the Buddy he'd do (2026-12-05): "I'll send the proposal by Friday". The Buddy's reply
// call picks these out of his message and marks them kept when he says they're done; open ones go
// back into every reply, and one that's due gets a single follow-up push. Older than 30 days, or kept,
// they leave the list.

export type Commitment = { id: string; text: string; by?: string; at: string; keptAt?: string; followedUp?: string };

const file = () => path.join(dataDir(), "buddy", "commitments.json");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function readCommitments(): Commitment[] {
  try {
    const v = JSON.parse(fs.readFileSync(file(), "utf8"));
    return Array.isArray(v) ? v.filter((c) => typeof c?.id === "string" && typeof c?.text === "string" && typeof c?.at === "string") : [];
  } catch {
    return [];
  }
}

function save(list: Commitment[]) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(`${file()}.${process.pid}.tmp`, JSON.stringify(list.slice(-200), null, 2));
  fs.renameSync(`${file()}.${process.pid}.tmp`, file());
}

// Open: not kept, and said in the last 30 days (or due within them).
export function openCommitments(today: string): Commitment[] {
  const cutoff = addDays(today, -30);
  return readCommitments().filter((c) => !c.keptAt && (c.at.slice(0, 10) >= cutoff || (c.by ?? "") >= cutoff));
}

// Applies what one reply found: new commitments (a repeat of an open one is skipped) and ids he kept.
export function applyCommitments(raw: unknown, kept: unknown, now = new Date()): { added: Commitment[]; kept: string[] } {
  const list = readCommitments();
  const open = new Set(list.filter((c) => !c.keptAt).map((c) => norm(c.text)));
  const added: Commitment[] = [];
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, 5)) {
    const text = String(r?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (text.length < 4 || open.has(norm(text))) continue;
    open.add(norm(text));
    const by = typeof r?.by === "string" && DAY.test(r.by) ? r.by : undefined;
    added.push({ id: `c-${now.getTime().toString(36)}-${added.length}`, text, ...(by ? { by } : {}), at: now.toISOString() });
  }
  const ids = new Set((Array.isArray(kept) ? kept : []).map(String));
  const closed: string[] = [];
  for (const c of list)
    if (ids.has(c.id) && !c.keptAt) {
      c.keptAt = now.toISOString();
      closed.push(c.id);
    }
  if (added.length || closed.length) save([...list, ...added]);
  return { added, kept: closed };
}

// Due today or earlier, not kept, never followed up: the runner pushes one follow-up each.
export function dueCommitments(today: string): Commitment[] {
  return openCommitments(today).filter((c) => c.by && c.by <= today && !c.followedUp);
}

export function markFollowedUp(id: string, day: string) {
  const list = readCommitments();
  const c = list.find((x) => x.id === id);
  if (!c) return;
  c.followedUp = day;
  save(list);
}

export const commitmentsText = (list: Commitment[], today: string) =>
  list.map((c) => `- [${c.id}] ${c.text} (said ${c.at.slice(0, 10)}${c.by ? `, by ${c.by}${c.by < today ? " — overdue" : c.by === today ? " — due today" : ""}` : ""})`).join("\n");
