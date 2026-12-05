import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./tenant";


// The brain: everything Lind does with agents, crystallized into the Obsidian vault. The PC collector
// (handoff/brain-collect.mjs) uploads condensed, redacted chats here; the runner (runner/brain.ts) turns
// them into wiki pages with Nemotron, adds GitHub commits and dashboard chats nightly, and runs the
// weekly Luna synthesis. This file is the shared storage both sides use.

export const BRAIN_DIR = () => path.join(dataDir(), "brain");
export const brainInbox = () => path.join(BRAIN_DIR(), "inbox");

export type BrainItem = {
  kind: "chat" | "graph" | "dashboard";
  id: string; // session id / repo / job id
  agent: string; // claude | codex | graphify | the dashboard agent
  title: string;
  project: string; // repo short name, or the folder the chat ran in
  firstAt: string;
  lastAt: string;
  text: string; // condensed and redacted on the PC
  source?: string; // where it came from (PC path, job URL)
};

export type SourceStatus = { lastRun?: string; lastOk?: string; items?: number; failures?: number; lastError?: string; note?: string };
export type BrainStatus = { updatedAt?: string; queue?: number; sources: Record<string, SourceStatus>; redactions?: number };

// One source's health on the Memory page. items adds up (brain passes); count replaces (a full sync).
export function setSourceStatus(source: string, patch: { ok?: boolean; error?: string; items?: number; count?: number; note?: string }, queue?: number) {
  const s: BrainStatus = readBrainStatus();
  const cur = s.sources[source] ?? {};
  const now = new Date().toISOString();
  s.sources[source] = {
    ...cur,
    lastRun: now,
    ...(patch.ok ? { lastOk: now, failures: 0, lastError: undefined } : {}),
    ...(patch.error ? { failures: (cur.failures ?? 0) + 1, lastError: patch.error.slice(0, 400) } : {}),
    ...(patch.items !== undefined ? { items: (cur.items ?? 0) + patch.items } : {}),
    ...(patch.count !== undefined ? { items: patch.count } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
  };
  s.updatedAt = now;
  if (queue !== undefined) s.queue = queue;
  fs.mkdirSync(BRAIN_DIR(), { recursive: true });
  fs.writeFileSync(path.join(BRAIN_DIR(), "status.json.tmp"), JSON.stringify(s, null, 2));
  fs.renameSync(path.join(BRAIN_DIR(), "status.json.tmp"), path.join(BRAIN_DIR(), "status.json"));
}

export const ITEM_KEY = (i: Pick<BrainItem, "kind" | "id">) => `${i.kind}-${i.id}`.replace(/[^\w.-]/g, "_").slice(0, 120);

// Latest version wins: a chat uploaded again before it was processed just replaces the queued copy.
export function queueBrainItem(item: BrainItem) {
  fs.mkdirSync(brainInbox(), { recursive: true });
  const file = path.join(brainInbox(), `${ITEM_KEY(item)}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(item));
  fs.renameSync(`${file}.tmp`, file);
}

export function readBrainStatus(): BrainStatus {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(BRAIN_DIR(), "status.json"), "utf8")) as BrainStatus;
    return { ...s, sources: s?.sources ?? {} };
  } catch {
    return { sources: {} };
  }
}

export function validBrainItem(b: Partial<BrainItem> | null): string | null {
  if (!b) return "missing body";
  if (b.kind !== "chat" && b.kind !== "graph") return "kind must be chat or graph";
  if (typeof b.id !== "string" || !/^[\w.-]{1,100}$/.test(b.id)) return "bad id";
  if (typeof b.text !== "string" || !b.text.trim()) return "empty text";
  if (b.text.length > 4_000_000) return "text too large";
  return null;
}
