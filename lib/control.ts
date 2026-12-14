import fs from "node:fs";
import os from "node:os";
import { DATA_DIR } from "./config";
import { failedRequests, listJobs, readHeartbeat, type Job } from "./store";
import { liveChats } from "./chat-live";
import { isOwner } from "./tenant";

let sample: { total: number; idle: number; at: number; pct: number | null } | undefined;
function resources() {
  const now = Date.now();
  if (!sample || now - sample.at >= 1000) {
    const cpus = os.cpus();
    const total = cpus.reduce((sum, cpu) => sum + Object.values(cpu.times).reduce((a, b) => a + b, 0), 0);
    const idle = cpus.reduce((sum, cpu) => sum + cpu.times.idle, 0);
    const pct = sample && total > sample.total ? Math.round(100 * (1 - (idle - sample.idle) / (total - sample.total))) : null;
    sample = { total, idle, at: now, pct };
  }
  let disk: number | null = null;
  let pressure: number | null = null;
  try {
    const stat = fs.statfsSync(DATA_DIR);
    if (stat.blocks) disk = Math.round(100 * (1 - stat.bavail / stat.blocks));
  } catch {
    /* filesystem statistics unavailable */
  }
  try {
    const value = fs.readFileSync("/proc/pressure/io", "utf8").match(/some avg10=([\d.]+)/);
    if (value) pressure = Number(value[1]);
  } catch {
    /* Linux PSI is optional */
  }
  return { cpu: sample.pct, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())), disk, pressure };
}

export function history(jobs: Job[]) {
  return jobs
    .flatMap((j) =>
      j.turns
        .filter((t) => t.endedAt && t.startedAt)
        .map((t) => ({
          id: j.id,
          agent: j.agent,
          title: j.title,
          end: t.endedAt!,
          ok: t.ok === true,
          duration: Math.max(0, Math.round((Date.parse(t.endedAt!) - Date.parse(t.startedAt!)) / 1000)),
          cost: t.costUsd ?? null,
        })),
    )
    .sort((a, b) => b.end.localeCompare(a.end))
    .slice(0, 50);
}

export function controlSnapshot() {
  if (!isOwner()) throw new Error("Owner only");
  const jobs = listJobs();
  const heartbeat = readHeartbeat();
  return {
    chats: liveChats(jobs, true),
    resources: resources(),
    history: history(jobs),
    failed: failedRequests(),
    heartbeat,
    at: new Date().toISOString(),
  };
}
export type Snapshot = ReturnType<typeof controlSnapshot>;
