import fs from "node:fs";
import { notify } from "./notify";

// The disk watchdog (2026-12-05): the 2026-12-04/05 slowdowns were the VPS stuck on disk (78–88 %
// iowait, swap) while Hermes ran hot, not the dashboard's code. Once a minute it reads /proc/stat;
// when iowait has stayed above IOWAIT_ALERT (50 %) for five readings in a row it pushes once, and
// again at most every 2 hours while it lasts. Off on machines without /proc (dev on Windows).

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "iowait:", ...a);
const LIMIT = () => Number(process.env.IOWAIT_ALERT ?? 50);
const RUN = 5;

export type CpuTimes = { total: number; iowait: number };

// The aggregate "cpu" line: user nice system idle iowait irq softirq steal …
export function readCpu(stat: string): CpuTimes | null {
  const line = stat.split("\n").find((l) => l.startsWith("cpu "));
  const n = line?.trim().split(/\s+/).slice(1).map(Number);
  if (!n || n.length < 5 || n.some((x) => !Number.isFinite(x))) return null;
  return { total: n.slice(0, 8).reduce((s, x) => s + x, 0), iowait: n[4] };
}

// Share of CPU time spent waiting on disk between two readings, in percent.
export function iowaitShare(prev: CpuTimes, cur: CpuTimes): number {
  const dt = cur.total - prev.total;
  return dt > 0 ? Math.round((100 * (cur.iowait - prev.iowait)) / dt) : 0;
}

// Five readings above the limit in a row → alert, then quiet for two hours.
export function shouldAlert(recent: number[], lastAlert: number, now: number, limit = LIMIT()): boolean {
  return recent.length >= RUN && recent.slice(-RUN).every((v) => v > limit) && now - lastAlert >= 2 * 3600_000;
}

const st = { prev: null as CpuTimes | null, at: 0, recent: [] as number[], lastAlert: 0 };

export function iowaitTick() {
  if (process.env.IOWAIT_ENABLED === "0" || Date.now() - st.at < 60_000) return;
  st.at = Date.now();
  let cur: CpuTimes | null = null;
  try {
    cur = readCpu(fs.readFileSync("/proc/stat", "utf8"));
  } catch {
    return;
  }
  if (!cur) return;
  if (st.prev) st.recent = [...st.recent, iowaitShare(st.prev, cur)].slice(-RUN);
  st.prev = cur;
  if (!shouldAlert(st.recent, st.lastAlert, Date.now())) return;
  st.lastAlert = Date.now();
  const avg = Math.round(st.recent.reduce((s, v) => s + v, 0) / st.recent.length);
  log("alert", st.recent.join(","));
  void notify({
    key: `iowait:${new Date().toISOString().slice(0, 13)}`,
    kind: "system",
    title: `The VPS is stuck on disk (${avg}% iowait for 5 min)`,
    body: "Pages will be slow. Usually Hermes or its chromium workers filling memory: check `docker stats` and `vmstat 1` on the box.",
    push: { title: "VPS stuck on disk", body: `${avg}% iowait for 5 minutes — the dashboard will be slow.` },
    href: "/website",
    priority: 3,
    expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
  }).catch((e) => log("notify", e instanceof Error ? e.message : e));
}
