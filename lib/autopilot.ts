import fs from "node:fs";
import path from "node:path";
import { calendarConnected, replacePlan, type PlanBlock } from "./calendar";
import { clockNow, coachNow, coachTz, dayProgress } from "./coach";

import { withLock } from "./file-lock";
import { tryFileLease } from "./async-file-lease";
import { planRevision } from "./planner-schedule";
import { activeBlocks, readPlan, restorePlan, savePlanIf, type DayPlan, type StoredBlock } from "./plan-store";
import { planDay, writePlanNote, type PlanReason } from "./planner";
import { agendaTasks, setTodoDays, todosFor } from "./todos";
import { dataDir } from "./tenant";

// Autopilot (v5.1, Lind's pick: fully automatic + undo). The runner does three things every day:
// - morning (07:30): Sol plans the day from tasks, goals and calendar and puts the blocks on Google
//   Calendar — unless Lind already made a plan for today.
// - midday (13:00): Sol re-plans the rest of the day around what's done; done and running blocks stay.
// - evening (21:20): counts what's unfinished and asks (v5.4.1, Lind: "not just move them
//   automatically") — tasks stay on his list, carried as overdue and re-planned, until he picks which
//   ones go to tomorrow on Today.
// v6 (2026-12-04): one way to (re)plan — fitDay. Blocks Lind pinned (a time he said, a block he added),
// done and running blocks and past history stay exactly where they are; the planner's own future blocks
// are replaced, never left behind as "missed"; every open task and every active goal gets time. The
// morning no longer skips because one block exists, and a voice save for today fits the day at once.
// Each step saves a snapshot first and records what it did in data/autopilot/<day>.json, so Today can
// show it and one tap undoes it (the plan file, the calendar blocks still ahead, the tasks' days).

export type Step = "morning" | "midday" | "evening";
// failed: retryable (the runner tries again); calendarPending: the plan is saved but the calendar
// write failed, so only that is retried.
export type StepLog = { at: string; summary: string; blocks?: number; moved?: number; left?: number; model?: string; skipped?: string; error?: string; failed?: boolean; calendarPending?: boolean; undoneAt?: string };
export type AutopilotDay = { day: string; steps: Partial<Record<Step, StepLog>> };
type Snapshot = { plan: DayPlan | null; todos: { id: string; day: string; due?: string }[] };

const dir = () => path.join(dataDir(), "autopilot");
const logFile = (day: string) => path.join(dir(), `${day}.json`);
const snapFile = (day: string, step: Step) => path.join(dir(), `${day}-${step}.snapshot.json`);
const settingsFile = () => path.join(dir(), "settings.json");

function writeJSON(f: string, v: unknown) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.${process.pid}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.${process.pid}.tmp`, f);
}
function readJSON<T>(f: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8")) ?? fallback;
  } catch {
    return fallback;
  }
}

export const autopilotEnabled = () => process.env.AUTOPILOT_ENABLED !== "0" && readJSON<{ enabled?: boolean }>(settingsFile(), {}).enabled !== false;
export const setAutopilotEnabled = (enabled: boolean) => writeJSON(settingsFile(), { enabled });
export const readAutopilot = (day: string): AutopilotDay => ({ day, steps: readJSON<AutopilotDay>(logFile(day), { day, steps: {} }).steps ?? {} });

// The day's log is changed by the runner (steps) and the web app (Undo): always under its lock.
function record(day: string, step: Step, log: StepLog | ((prev: StepLog | undefined) => StepLog)) {
  withLock(`autopilot-${day}`, () => {
    const a = readAutopilot(day);
    a.steps[step] = typeof log === "function" ? log(a.steps[step]) : log;
    writeJSON(logFile(day), a);
  });
}
export const markStep = (day: string, step: Step, log: StepLog) => record(day, step, log);

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const endMin = (b: Pick<PlanBlock, "start" | "end">) => b.end <= b.start ? 1440 + toMin(b.end) : toMin(b.end);
const asPlanBlock = (b: StoredBlock): PlanBlock => ({ blockId: b.id, start: b.start, end: b.end, title: b.title, kind: b.kind, taskId: b.taskId, goalId: b.goalId });

// The calendar blocks still ahead, from the saved plan.
export async function syncCalendar(day: string): Promise<string | undefined> {
  if (!calendarConnected()) return;
  const now = toMin(clockNow());
  try {
    await replacePlan(day, activeBlocks(readPlan(day)).filter((b) => endMin(b) > now).map(asPlanBlock));
  } catch (e) {
    return `Calendar: ${e instanceof Error ? e.message : e}`;
  }
}

// Saves the plan only if `guard` still agrees with the plan as it is now (see savePlanIf), then the
// vault note and the calendar. Returns null when the guard declined.
async function apply(day: string, guard: (current: DayPlan | null) => PlanBlock[] | null, summary: string, note: string, snapshot: Step | "fit", replaceFrom?: string): Promise<{ blocks: PlanBlock[]; calendarError?: string } | null> {
  let saved: PlanBlock[] = [];
  const plan = savePlanIf(
    day,
    (current) => {
      const b = guard(current);
      if (b) {
        // The snapshot for Undo is the plan exactly as it was when this one replaced it.
        writeJSON(snapFile(day, snapshot as Step), { plan: current, todos: [] } satisfies Snapshot);
        saved = b;
      }
      return b;
    },
    { tz: coachTz(), summary, note, replaceFrom },
  );
  if (!plan) return null;
  saved = activeBlocks(plan).map(asPlanBlock);
  writePlanNote(day, saved, summary, note);
  return { blocks: saved, calendarError: await syncCalendar(day) };
}

// What a re-plan must not move: his pinned blocks, what's done or running, and history (anything over
// that isn't a plain unstarted plan — those drop out as missed, the rest of the day is planned again).
const fixedBlock = (now: string) => (b: StoredBlock) => !!b.pinned || !!b.startedAt || b.status === "done" || b.status === "running" || (b.start <= now && endMin(b) > toMin(now)) || (b.status !== "planned" && endMin(b) <= toMin(now));

type BeginCommit = () => boolean;
type Fit = { blocks: number; summary: string; model: string; error?: string; calendarError?: string; kept: number; reason?: PlanReason; left?: number };
// Plan the rest of `day` from now around the fixed blocks. `keepAll` (the morning) also keeps every
// block already on the plan, so a plan he made the night before is filled in, not replaced.
async function refit(day: string, note: string, label: string, snapshot: Step | "fit", beginCommit: BeginCommit, keepAll = false): Promise<Fit> {
  const at = new Date().toISOString();
  const now = clockNow();
  const fixed = keepAll ? () => true : fixedBlock(now);
  const base = readPlan(day);
  const revision = planRevision(base);
  const keep = activeBlocks(base).filter(fixed).map(asPlanBlock);
  const plan = await planDay(note, { useSol: true, keep, skipMissedToday: !keepAll });
  if (plan.day !== day) return { blocks: 0, kept: keep.length, summary: "The planner saved no changes because the date changed.", model: plan.model, error: "day-changed" };
  const fresh = plan.blocks.filter((b) => !keep.some((k) => k.blockId === b.blockId));
  const replaceFrom = clockNow();
  const clearing = !fresh.length && !keepAll && (plan.reason === "no-free-time" || plan.reason === "nothing-new")
    && activeBlocks(base).some((b) => !fixed(b) && b.status === "planned" && b.start >= replaceFrom);
  if (!fresh.length && !clearing) return { blocks: 0, kept: keep.length, summary: plan.summary || "No free time left to plan.", model: plan.model, error: "no blocks", reason: plan.reason, left: plan.left };
  const summary = clearing ? `${plan.summary} Cleared old time blocks and kept the tasks on your list.` : plan.summary;
  const changed = { blocks: 0, kept: keep.length, summary: "The plan changed while I was working on it. Tap Fit again.", model: plan.model, error: "changed" };
  // The web app and runner are separate processes. Re-check the original revision under the
  // plan lock and do not overlap the plan, vault and calendar commit of two autopilot runs.
  if (!beginCommit()) return changed;
  const release = tryFileLease(`refit-commit-${day}`);
  if (!release) return changed;
  try {
    const r = await apply(
      day,
      (current) => {
        if (coachNow().day !== day || planRevision(current) !== revision) return null;
        const ids = new Set(plan.blocks.map((b) => b.blockId));
        const stay = activeBlocks(current)
          .filter((b) => !ids.has(b.id) && (fixed(b) || b.updatedAt! > at))
          .map(asPlanBlock);
        const clash = (x: PlanBlock) => stay.some((s) => toMin(x.start) < endMin(s) && endMin(x) > toMin(s.start));
        return [...stay, ...plan.blocks.filter((b) => keep.some((k) => k.blockId === b.blockId) || !clash(b))].sort((a, z) => a.start.localeCompare(z.start));
      },
      summary,
      label,
      snapshot,
      replaceFrom,
    );
    if (!r) return changed;
    return { blocks: r.blocks.length - keep.length, kept: keep.length, summary, model: plan.model, calendarError: r.calendarError };
  } finally { release(); }
}

// After a voice save (or "Fit my day"): the rest of today, re-planned around everything he fixed.
export async function fitDay(note: string): Promise<Fit> {
  const day = coachNow().day;
  const said = note.trim() ? `What he just said (plan the rest of today with it): ${note.trim().slice(0, 4000)}` : "Fit the rest of today around what's fixed.";
  return withRefit(day, (begin) => refit(day, said, "Fitted to what you said", "fit", begin));
}

// Queue planning per account/day. A timeout invalidates only the draft, not a commit already
// in progress. Waiting for that commit keeps the plan, vault and calendar writes in order.
const running = new Map<string, Promise<Fit>>();
const REFIT_MS = () => Number(process.env.REFIT_TIMEOUT_MS) || 12 * 60_000;
export async function withRefit(day: string, fn: (beginCommit: BeginCommit) => Promise<Fit>): Promise<Fit> {
  const key = `${dataDir()}:${day}`;
  const prev = running.get(key);
  const next = (prev ? prev.catch(() => null) : Promise.resolve()).then(async () => {
    let timer!: ReturnType<typeof setTimeout>;
    let expired = false;
    const deadline = new Promise<Fit>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve({ blocks: 0, kept: 0, summary: "Planning took too long. Your existing plan was not changed.", model: "—", error: "timeout" });
      }, REFIT_MS());
    });
    const beginCommit = () => {
      if (expired) return false;
      clearTimeout(timer);
      return true;
    };
    try { return await Promise.race([fn(beginCommit), deadline]); }
    finally { clearTimeout(timer); }
  });
  running.set(key, next);
  try { return await next; }
  finally { if (running.get(key) === next) running.delete(key); }
}

export async function runMorning(): Promise<StepLog> {
  const day = coachNow().day;
  const at = new Date().toISOString();
  const t = todosFor(day);
  const r = await withRefit(day, (begin) => refit(day, "Autopilot morning plan: plan the whole day.", "Planned by Autopilot (morning)", "morning", begin, true));
  if (r.error === "day-changed") return logged(day, "morning", { at, summary: r.summary, skipped: "day-changed" });
  // Everything already has a place (he planned it himself): nothing to add, which isn't a failure.
  // Only when there was truly nothing left to place: an unreadable calendar or a day with no room for
  // open tasks is a problem to tell him about, not "already planned".
  if (r.error === "no blocks" && r.kept && (r.reason === "nothing-new" || r.reason === undefined) && !r.left) return logged(day, "morning", { at, summary: `Your ${r.kept} blocks already cover today — I left them as they are.`, skipped: "planned", model: r.model });
  if (r.error === "no blocks" && r.reason === "nothing-new" && !r.kept) return logged(day, "morning", { at, summary: "Nothing open to plan today — add tasks or a goal and I'll fit them in.", skipped: "empty", model: r.model });
  if (r.error) return logged(day, "morning", { at, summary: r.summary || "Nothing to plan.", error: r.error, failed: true, model: r.model });
  return logged(day, "morning", { at, summary: r.summary || `${r.blocks} blocks for ${agendaTasks(day, t).length} tasks.`, blocks: r.blocks, model: r.model, error: r.calendarError, calendarPending: !!r.calendarError });
}

export async function runMidday(): Promise<StepLog> {
  const day = coachNow().day;
  const at = new Date().toISOString();
  const blocks = activeBlocks(readPlan(day));
  const p = await dayProgress();
  if (!blocks.length && !p.tasksTotal) return logged(day, "midday", { at, summary: "Nothing planned and no tasks — nothing to re-plan.", skipped: "empty" });
  const note = `Autopilot midday re-plan. ${p.percent}% of today's work is done (aim ~${p.expected}%), ${p.workLeftMin} minutes of task work left and ${p.freeMin} free minutes before the day ends.${p.overloadMin ? " It doesn't all fit: keep the most important, leave the rest out and say what was left out." : ""} Plan only from now on.`;
  const r = await withRefit(day, (begin) => refit(day, note, "Re-planned by Autopilot (midday)", "midday", begin));
  if (r.error === "day-changed") return logged(day, "midday", { at, summary: r.summary, skipped: "day-changed" });
  if (r.error) return logged(day, "midday", { at, summary: r.summary || "No free time left to re-plan.", error: r.error, failed: true, model: r.model });
  return logged(day, "midday", { at, summary: r.summary, blocks: r.blocks, model: r.model, error: r.calendarError, calendarPending: !!r.calendarError });
}

export function runEvening(): StepLog {
  const day = coachNow().day;
  const at = new Date().toISOString();
  const t = todosFor(day);
  const open = agendaTasks(day, t);
  const backlog = t.overdue.filter((x) => !open.includes(x)).length;
  const summary = open.length
    ? `${open.length} from today still open: ${open.slice(0, 3).map((x) => x.title).join(", ")}${open.length > 3 ? "…" : ""}.`
    : t.done.length ? `All ${t.done.length} done today.` : "No tasks left for today.";
  return logged(day, "evening", { at, summary: summary + (backlog > 0 ? ` ${backlog} still in All tasks.` : ""), moved: 0, left: open.length + Math.max(0, backlog) });
}

function logged(day: string, step: Step, log: StepLog): StepLog {
  record(day, step, log);
  return log;
}

// Undo a step: plan file and tasks back to the snapshot, the calendar's future blocks rewritten to match.
export async function undoStep(day: string, step: Step): Promise<{ ok: boolean; error?: string }> {
  const log = readAutopilot(day).steps[step];
  const snap = readJSON<Snapshot | null>(snapFile(day, step), null);
  if (!log || !snap || log.undoneAt || log.skipped) return { ok: false, error: "Nothing to undo for that step." };
  // Mark it undone first (under the log's lock), so a second tap or the runner can't act on it again.
  let already = false;
  record(day, step, (prev) => {
    already = !!prev?.undoneAt;
    return { ...(prev ?? log), undoneAt: prev?.undoneAt ?? new Date().toISOString() };
  });
  if (already) return { ok: false, error: "Already undone." };
  // The evening step only moved tasks: its Undo touches only tasks (the plan may have changed since).
  if (step === "evening") {
    if (snap.todos.length) setTodoDays(snap.todos);
    return { ok: true };
  }
  restorePlan(day, snap.plan);
  return { ok: true, error: await syncCalendar(day) };
}
