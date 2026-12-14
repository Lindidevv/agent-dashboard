import { repoShort } from "./config";
import { parseProgress, type LogLike } from "./progress";
import { listJobs, readLog, type Job } from "./store";

// The chats board (v5): every chat that's working or waiting on Lind, with where it is — its own step
// plan (PLAN / STEP / DONE), else the phase read from its latest tool calls — and its latest line.

export type LiveChat = {
  id: string;
  title: string;
  agent: string;
  repo: string;
  status: string;
  updatedAt: string;
  step: number | null;
  total: number | null;
  stepTitle: string | null;
  phase: string | null;
  steps: { n: number; title: string; status: "done" | "active" | "todo" }[];
  files: number;
  commands: number;
  startedAt?: string;
  last: string; // the newest thing it said or did, one line
  pr?: string;
  approval?: string;
  paths: string[];
  interrupted: boolean;
  saved?: string;
  canControl: boolean;
  queue?: number;
};

const oneLine = (s: string) =>
  s
    .replace(/^\s*(STEP\s+\d+\s*\/\s*\d+\s*:.*|DONE\s+\d+|PLAN:.*)\s*$/gim, "")
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

export function approvalRequest(result?: string) {
  return result
    ?.trim()
    .match(/(?:^|\n)APPROVAL REQUIRED:[ \t]*([^\n]{1,600})$/)?.[1]
    ?.trim();
}

export function approvalFor(job: Job) {
  if (job.declinedAt === job.turns.length || job.status !== "waiting" || job.pending || (job.owner && job.owner !== "vps")) return;
  return approvalRequest(job.turns.at(-1)?.result);
}

export function liveChats(jobs = listJobs(), all = false): LiveChat[] {
  const queued = jobs.filter((j) => j.status === "queued").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  let recent = 0;
  const dayAgo = new Date(Date.now() - 36 * 3600_000).toISOString();
  return jobs
    .filter(
      (j) =>
        ["running", "queued", "preparing"].includes(j.status) ||
        !!approvalFor(j) ||
        (j.status === "failed" && !!j.pending) ||
        (all && recent++ < 25) ||
        ((j.status === "waiting" || j.status === "failed") && (j.updatedAt ?? "") >= dayAgo),
    )
    .map((j) => {
      const log = readLog(j.id, 600) as LogLike[];
      const p = parseProgress(log);
      const lastText = [...log]
        .reverse()
        .find((e) => (e.kind === "text" || e.kind === "result" || e.kind === "tool" || e.kind === "error") && oneLine(e.text ?? ""));
      const active = p.steps.find((s) => s.status === "active");
      return {
        id: j.id,
        title: j.title,
        agent: j.agent,
        repo: repoShort(j.repo),
        status: j.status,
        updatedAt: j.updatedAt ?? j.createdAt,
        step: p.current,
        total: p.total,
        stepTitle: active?.title ?? null,
        phase: p.phase,
        steps: p.steps.map((s) => ({ n: s.n, title: s.title, status: s.status })),
        files: p.files.length,
        paths: p.files.slice(-8),
        saved: j.status === "failed" && j.pending ? j.pending.prompt || j.pending.skills?.join(", ") || "Pending reply" : undefined,
        approval: approvalFor(j),
        interrupted: j.status === "failed" && !!j.error?.includes("runner restart"),
        canControl: !j.owner || j.owner === "vps",
        queue: j.status === "queued" ? queued.filter((q) => q.agent === j.agent).indexOf(j) + 1 : undefined,
        commands: p.commands,
        startedAt: p.startedAt,
        last:
          j.status === "failed" && j.error
            ? oneLine(j.error)
            : lastText
              ? `${lastText.kind === "tool" ? "→ " : ""}${oneLine(lastText.text ?? "")}`
              : "",
        pr: j.prUrl,
      };
    })
    .sort((a, z) => rank(a.status) - rank(z.status) || z.updatedAt.localeCompare(a.updatedAt));
}

const rank = (s: string) => (s === "running" ? 0 : s === "preparing" ? 1 : s === "queued" ? 2 : s === "waiting" ? 3 : 4);
