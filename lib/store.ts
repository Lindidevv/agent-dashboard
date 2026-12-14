import fs from "node:fs";
import path from "node:path";
import type { GroupKind } from "./agents";
import { canonicalRepo, DATA_DIR, repoFromLabel, type AgentKey, type RepoKey } from "./config";
import { isOwner } from "./tenant";

// One JSON file per job plus an NDJSON log per job. Personal scale — no database needed.

// waiting = turn finished, a reply continues the session; closed = the Linear issue was completed or cancelled;
// preparing = a PC hand-off whose context (worktree, transcript, dossier) is still being set up.
export type JobStatus = "queued" | "running" | "waiting" | "failed" | "cancelled" | "closed" | "preparing";

// A chat handed off from the PC (hand-off v2). The raw transcript lives in handoffs/sessions/<sid>/<gen>/.
export type Imported = {
  sessionId: string;
  generation: string;
  mode: "native" | "summary"; // native = the PC session itself resumes; summary = a new session from the dossier
  pcCwd: string;
  pcTranscriptPath: string;
  pcProjectDir: string;
  snapshot?: { ref: string; sha: string; pcBranch?: string; boundary: string };
  contextDir?: string; // the .handoff/ folder beside the code
  dossier?: "building" | "ready" | "failed";
  dossierError?: string;
  needsPreamble: boolean;
  // Take-back: the runner freezes the chat, pushes the branch and writes an export the PC downloads.
  export?: { status: "pending" | "ready" | "failed"; at?: string; digest?: string; error?: string };
};

export type Turn = {
  prompt: string;
  skills?: string[]; // picked with "/" — invoked by the runner, never parsed out of the text
  source: "linear" | "dashboard" | "linear-comment" | "handoff";
  startedAt?: string;
  endedAt?: string;
  ok?: boolean;
  result?: string;
  costUsd?: number;
  decision?: "approve" | "decline";
  recovered?: boolean;
};

// Ask-all fans one prompt out to several agents; a relay chains plan → build → review.
export type JobGroup = { id: string; kind: GroupKind; step: number; steps: AgentKey[]; task: string };

export type Job = {
  id: string; // Linear identifier (LIN-42), or C-xxxx for a chat that isn't tracked in Linear
  agent: AgentKey;
  issueId?: string;
  issueUrl?: string;
  title: string;
  description: string;
  repo: RepoKey; // GitHub full name
  base?: string; // branch the work starts from / the PR targets
  branch: string;
  fromBranch?: string; // hand-off / relay review: continue an existing branch instead of starting from base
  group?: JobGroup;
  status: JobStatus;
  sessionId?: string;
  fromSha?: string; // hand-off: start the branch at this commit (fetched from fetchRef)
  fetchRef?: string;
  imported?: Imported;
  owner?: "vps" | "returning" | "pc"; // who may continue an imported chat
  seenEvents?: string[]; // inbox event ids already applied (crash-safe dedupe)
  prUrl?: string;
  declinedAt?: number; // turn count when the owner declined a request
  pending?: Turn; // next turn waiting for the runner
  turns: Turn[];
  seenCommentIds: string[];
  createdAt: string;
  updatedAt: string;
  error?: string;
};

const jobsDir = path.join(DATA_DIR, "jobs");
const logsDir = path.join(DATA_DIR, "logs");

function ensureDirs() {
  fs.mkdirSync(jobsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
}

const jobFile = (id: string) => path.join(jobsDir, `${id.replace(/[^A-Za-z0-9-]/g, "")}.json`);
export const logFile = (id: string) => path.join(logsDir, `${id.replace(/[^A-Za-z0-9-]/g, "")}.ndjson`);

export function readJob(id: string): Job | null {
  if (!isOwner()) return null; // coding-agent chats are the owner's alone
  try {
    const raw = JSON.parse(fs.readFileSync(jobFile(id), "utf8")) as Partial<Job>;
    // Files may predate the current shape — fill what's missing.
    const repo = raw?.repo ?? "";
    return {
      ...(raw as Job),
      agent: raw?.agent ?? "claude",
      // Early jobs stored "383" / "agent-dashboard" instead of the GitHub full name.
      repo: repo.includes("/") ? canonicalRepo(repo) : (repoFromLabel(`repo:${repo}`) ?? repo),
      turns: raw?.turns ?? [],
      seenCommentIds: raw?.seenCommentIds ?? [],
    };
  } catch {
    return null;
  }
}

export function writeJob(job: Job) {
  ensureDirs();
  job.updatedAt = new Date(Math.max(Date.now(), (Date.parse(job.updatedAt) || 0) + 1)).toISOString();
  const file = jobFile(job.id);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(job, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

// Reuse immutable snapshots between dashboard polls. Runner callers get their own copies.
const jobCache = new Map<string, { stamp: string; job: Job }>();
function cachedJob(file: string) {
  try {
    const st = fs.statSync(path.join(jobsDir, file), { bigint: true });
    const stamp = [st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":");
    const cached = jobCache.get(file);
    if (cached?.stamp === stamp) return structuredClone(cached.job);
    const job = readJob(file.slice(0, -5));
    if (job) {
      if (jobCache.size >= 500) jobCache.delete(jobCache.keys().next().value!);
      jobCache.set(file, { stamp, job: structuredClone(job) });
    }
    return job;
  } catch {
    return null;
  }
}

export function jobIds() {
  if (!isOwner()) return [];
  ensureDirs();
  return fs
    .readdirSync(jobsDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5));
}

export function listJobs(): Job[] {
  if (!isOwner()) return [];
  ensureDirs();
  return fs
    .readdirSync(jobsDir)
    .filter((f) => f.endsWith(".json"))
    .map(cachedJob)
    .filter((j): j is Job => j !== null)
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export function appendLog(id: string, event: unknown) {
  ensureDirs();
  fs.appendFileSync(logFile(id), JSON.stringify({ t: new Date().toISOString(), ...(event as object) }) + "\n");
}

// Keep a bounded cache of immutable log tails. A partial record is retried on the next append.
const tails = new Map<string, { stamp: string; entries: Record<string, unknown>[] }>();
export function readLog(id: string, maxLines = 400): Record<string, unknown>[] {
  if (!isOwner() || maxLines <= 0) return [];
  const file = logFile(id);
  try {
    const stat = fs.statSync(file, { bigint: true });
    const stamp = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    const cached = tails.get(file);
    if (cached?.stamp === stamp && maxLines <= 600) return cached.entries.slice(-maxLines);
    const size = Number(stat.size);
    const start = Math.max(0, size - 1024 * 1024);
    const buf = Buffer.alloc(size - start);
    const fd = fs.openSync(file, "r");
    let n = 0;
    try {
      while (n < buf.length) {
        const count = fs.readSync(fd, buf, n, buf.length - n, start + n);
        if (!count) break;
        n += count;
      }
    } finally {
      fs.closeSync(fd);
    }
    const lines = buf.toString("utf8", 0, n).split("\n");
    if (start) lines.shift();
    const entries = lines
      .filter(Boolean)
      .slice(-Math.max(600, maxLines))
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
    if (tails.size >= 32) tails.delete(tails.keys().next().value!);
    tails.set(file, { stamp, entries: entries.slice(-600) });
    return entries.slice(-maxLines);
  } catch {
    return [];
  }
}

// Only the runner writes job files. The web app drops requests into an inbox the runner drains,
// so a reply sent mid-run can't be overwritten by the runner's next save.
export type NewChat = {
  id: string;
  agent: AgentKey;
  repo: RepoKey;
  title: string;
  prompt: string;
  skills?: string[];
  fromBranch?: string;
  source: "dashboard" | "handoff";
  group?: JobGroup;
};

export type InboxItem = (
  | { kind: "create"; chat: NewChat } // a chat not tracked in Linear
  | { kind: "reply"; decision?: "approve" | "decline"; jobId: string; prompt: string; skills?: string[] }
  | { kind: "resume-saved"; jobId: string }
  | { kind: "cancel"; jobId: string }
  | { kind: "archive"; jobId: string } // a finished chat: close it and free its worktree
  | { kind: "return"; jobId: string } // take-back: freeze a hand-off and export it for the PC
  | { kind: "keep"; jobId: string } // undo a return that the PC hasn't completed
  | { kind: "complete"; jobId: string; digest: string } // the PC installed the export
  | { kind: "room-create"; room: { id: string; task: string; repo?: string; agents: AgentKey[]; seats?: string[] } } // a Roast room
  | { kind: "room-cancel"; roomId: string }
  | { kind: "sync" }
  | { kind: "skill-install"; url: string } // Settings: install skills from a GitHub URL
) & { eventId?: string; revision?: string }; // sync = poll Linear / look for new hand-offs now

export { pushInbox, claimInbox, failedRequests, retryRequest } from "./runner-inbox";

// Runner liveness, shown on the dashboard.
const heartbeatFile = () => path.join(DATA_DIR, "runner-heartbeat.json");

type Heartbeat = { recovering?: number; active: string[]; draining?: boolean; drained?: string; pid?: number; rssMiB?: Record<string, number> };
export function writeHeartbeat(info: Heartbeat) {
  ensureDirs();
  fs.writeFileSync(heartbeatFile() + ".tmp", JSON.stringify({ at: new Date().toISOString(), ...info }));
  fs.renameSync(heartbeatFile() + ".tmp", heartbeatFile());
}

export function readHeartbeat(): Partial<Heartbeat> & { at?: string } {
  try {
    return JSON.parse(fs.readFileSync(heartbeatFile(), "utf8")) ?? {};
  } catch {
    return {};
  }
}
