import { clockNow, coachNow, coachTz } from "../lib/coach";
import { memoryTasksLastRun, refreshMemoryTasks } from "../lib/memory-tasks";
import { perTenant } from "../lib/tenant";

// Tasks from memory, runner side (2026-12-07): from 06:45 (before Autopilot plans the day at 07:30)
// to 21:00, at most every 3 hours, read what changed in memory and add the next steps it names.
const log = (...a: unknown[]) => console.log(new Date().toISOString(), "memory-tasks:", ...a);
const EVERY = 3 * 3600_000;
const st = perTenant(() => ({ busy: false, failedAt: 0 }));

export function memoryTasksTick() {
  if (st().busy || process.env.MEMORY_TASKS_ENABLED === "0") return;
  const minute = clockNow(coachTz());
  if (minute < (process.env.MEMORY_TASKS_FROM ?? "06:45") || minute > "21:00") return;
  const last = Date.parse(memoryTasksLastRun() ?? "");
  // A failed look (provider down) is retried after 20 minutes, not three hours.
  if ((Number.isFinite(last) && Date.now() - last < EVERY) || Date.now() - st().failedAt < 20 * 60_000) return;
  st().busy = true;
  void refreshMemoryTasks(coachNow().day)
    .then((r) => { if (r.added || r.considered) log(`read ${r.considered} new notes, added ${r.added} tasks`); })
    .catch((e) => {
      st().failedAt = Date.now();
      log(e instanceof Error ? e.message : e);
    })
    .finally(() => (st().busy = false));
}
