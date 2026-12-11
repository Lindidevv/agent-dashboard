import { createHash } from "node:crypto";
import { addDays, dayString, type CalEvent, type PlanBlock } from "./calendar";
import { activeBlocks, blockId, type DayPlan } from "./plan-store";
import { effortOf, remainingMin, type Todo } from "./todos";

export type FreeSlot = { start: number; end: number };
const QUARTER = 15;
export const MAX_PLAN_BLOCKS = 30;
const dayMinutes = 24 * 60;
const ceilQuarter = (m: number) => Math.ceil(m / QUARTER) * QUARTER;
const floorQuarter = (m: number) => Math.floor(m / QUARTER) * QUARTER;

export function minuteOf(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return NaN;
  const hour = Number(match[1]), min = Number(match[2]);
  return hour < 24 && min < 60 ? hour * 60 + min : NaN;
}

export const toHHMM = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function dateAndMinute(value: string | Date, tz: string): { day: string; minute: number } | undefined {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return;
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  return { day: dayString(tz, date), minute: minuteOf(clock) + (date.getUTCSeconds() + date.getUTCMilliseconds() / 1000) / 60 };
}

export function planRevision(plan: DayPlan | null): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex");
}

export function protectedPlanBlocks(plan: DayPlan | null, now: Date, tz: string): PlanBlock[] {
  const cutoff = dateAndMinute(now, tz)?.minute ?? 0;
  return activeBlocks(plan)
    .filter((b) => b.pinned || b.startedAt || b.status === "running" || b.status === "done" || minuteOf(b.end) <= cutoff || minuteOf(b.start) <= cutoff && timesOf(b).end > cutoff)
    .map(({ id, start, end, title, kind, projectId, taskId, goalId, pinned }) =>
      ({ blockId: id, start, end, title, kind, projectId, taskId, goalId, pinned }));
}

export function eventOnDay(e: CalEvent, day: string, tz: string): boolean {
  if (e.allDay) return e.start <= day && e.end > day;
  const start = dateAndMinute(e.start, tz), end = dateAndMinute(e.end, tz);
  return !!start && !!end && start.day <= day && (end.day > day || (end.day === day && end.minute > 0));
}

export function freePlanningSlots(t: { today: string; tz: string; events: CalEvent[] }, now: Date, extraBusy: FreeSlot[], dayStart: string, dayEnd: string, exact = false): FreeSlot[] {
  const local = dateAndMinute(now, t.tz);
  if (!local || local.day > t.today) return [];
  const up = exact ? Math.ceil : ceilQuarter, down = exact ? Math.floor : floorQuarter;
  const start = Math.max(up(minuteOf(dayStart)), local.day === t.today ? up(local.minute) : 0);
  const end = down(minuteOf(dayEnd));
  if (!(end - start >= (exact ? 1 : QUARTER))) return [];
  const busy = [...extraBusy];
  for (const event of t.events) {
    // All-day entries describe the date, not a timed commitment. Our old plan is replaceable;
    // the caller supplies any kept current blocks explicitly.
    if (event.allDay || event.planned || !eventOnDay(event, t.today, t.tz)) continue;
    const s = dateAndMinute(event.start, t.tz)!, e = dateAndMinute(event.end, t.tz)!;
    busy.push({ start: s.day < t.today ? 0 : down(s.minute), end: e.day > t.today ? dayMinutes : up(e.minute) });
  }
  return subtractSlots([{ start, end }], busy, exact);
}

function subtractSlots(free: FreeSlot[], occupied: FreeSlot[], exact = false): FreeSlot[] {
  let slots = free;
  for (const block of occupied) {
    if (!(block.start < block.end)) continue;
    slots = slots.flatMap((slot) => {
      if (block.start >= slot.end || block.end <= slot.start) return [slot];
      const left = { start: slot.start, end: exact ? block.start : floorQuarter(block.start) };
      const right = { start: exact ? block.end : ceilQuarter(block.end), end: slot.end };
      return [left, right].filter((part) => part.end - part.start >= (exact ? 1 : QUARTER));
    });
  }
  return slots;
}

export const timesOf = (b: Pick<PlanBlock, "start" | "end">): FreeSlot => ({ start: minuteOf(b.start), end: b.end <= b.start ? dayMinutes + minuteOf(b.end) : minuteOf(b.end) });

export function taskDeadline(t: Todo, day: string): number {
  const timed = t.due?.startsWith(`${day}T`) ? minuteOf(t.due.slice(11)) : NaN;
  return Number.isFinite(timed) ? floorQuarter(timed) : dayMinutes;
}
const targetMin = (t: Todo) => ceilQuarter(remainingMin(t));

export function rankPlanningTasks(tasks: Todo[], day: string): Todo[] {
  return tasks.filter((t) => !t.done && targetMin(t) > 0).sort((a, b) =>
    Number(b.due?.startsWith(day) ?? false) - Number(a.due?.startsWith(day) ?? false)
    || taskDeadline(a, day) - taskDeadline(b, day)
    || Number(b.source === "mentor") - Number(a.source === "mentor")
    || b.priority - a.priority
    || (a.due ?? "9999").localeCompare(b.due ?? "9999")
    || a.createdAt.localeCompare(b.createdAt)
    || a.id.localeCompare(b.id)
  );
}

function durationOf(block: PlanBlock): number {
  const { start, end } = timesOf(block);
  return end > start ? end - start : 0;
}

function usedMinutes(blocks: PlanBlock[]): Map<string, number> {
  const used = new Map<string, number>();
  for (const b of blocks) if (b.taskId) used.set(b.taskId, (used.get(b.taskId) ?? 0) + durationOf(b));
  return used;
}

const uncovered = (t: Todo, used: Map<string, number>) => ceilQuarter(Math.max(0, targetMin(t) - (used.get(t.id) ?? 0)));

// Effort-sized time (2026-12-07, Lind: "bigger windows for harder tasks that need more focus, less for
// the easier ones"): deep work gets sessions up to two hours, in the focus window (PLAN_FOCUS_HOURS,
// default 09:00-13:00) when it has room, never squeezed into a gap under 45 minutes, with a breather
// after. Light work gets sessions of at most 45 minutes and takes the tightest gap that fits, outside the
// focus window when it can, so the long stretches stay free for the hard things.
export const DEEP_SESSION = 120;
export const LIGHT_SESSION = 45;
const DEEP_MIN = 45;
export function focusWindow(): FreeSlot {
  const [a, b] = (process.env.PLAN_FOCUS_HOURS ?? "09:00-13:00").split("-").map(minuteOf);
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? { start: a, end: b } : { start: 540, end: 780 };
}
const sessionCap = (t: Todo) => (effortOf(t) === "deep" ? DEEP_SESSION : LIGHT_SESSION);
const inFocus = (s: FreeSlot, w: FreeSlot) => Math.max(0, Math.min(s.end, w.end) - Math.max(s.start, w.start));

function pickSlot(task: Todo, eligible: FreeSlot[], desired: number, remaining: number): FreeSlot | undefined {
  const fits = eligible.filter((s) => s.end - s.start >= desired);
  const w = focusWindow();
  if (effortOf(task) === "deep") {
    // The focus window first (starting inside it), then any slot that fits, then the longest usable one.
    const focus = fits.filter((s) => s.start < w.end && s.end > w.start)
      .map((s) => ({ start: Math.max(s.start, w.start), end: s.end }))
      .find((s) => s.start < w.end && s.end - s.start >= desired);
    const usable = eligible.filter((s) => s.end - s.start >= Math.min(DEEP_MIN, remaining));
    return focus ?? fits[0] ?? [...usable].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  }
  // Light: the tightest fitting gap, preferring time outside the focus window; then whatever is first.
  const best = [...fits].sort((a, b) => Number(inFocus(a, w) > 0) - Number(inFocus(b, w) > 0) || (a.end - a.start) - (b.end - b.start) || a.start - b.start)[0];
  return best ?? eligible[0];
}

// Important first, and within that the deep work, so hard tasks claim the long blocks before small ones
// nibble them away — but a small urgent task still goes before a deep task that can wait.
export function placementOrder(tasks: Todo[], day: string): Todo[] {
  const soon = addDays(day, 3);
  const important = (t: Todo) => t.priority >= 2 || !!t.goalId || t.source === "mentor" || (!!t.due && t.due.slice(0, 10) <= soon);
  const group = (t: Todo) => (important(t) ? 0 : 2) + (effortOf(t) === "deep" ? 0 : 1);
  return tasks.map((t, i) => ({ t, i })).sort((a, b) => group(a.t) - group(b.t) || a.i - b.i).map((x) => x.t);
}

function placeTasks(day: string, free: FreeSlot[], tasks: Todo[], occupied: PlanBlock[], max: number): PlanBlock[] {
  let slots = subtractSlots(free, occupied.map(timesOf));
  const used = usedMinutes(occupied);
  const result: PlanBlock[] = [];
  for (const task of tasks) {
    let remaining = uncovered(task, used);
    const limit = taskDeadline(task, day);
    const cap = sessionCap(task);
    const deep = effortOf(task) === "deep";
    let earliest = 0;
    while (remaining >= QUARTER && result.length < max) {
      const desired = Math.min(cap, remaining);
      const eligible = slots.map((slot) => ({
        start: Math.max(slot.start, earliest), end: Math.min(slot.end, limit),
      })).filter((slot) => slot.end - slot.start >= QUARTER);
      const slot = pickSlot(task, eligible, desired, remaining);
      if (!slot) break;
      const span = floorQuarter(Math.min(desired, slot.end - slot.start));
      if (span < QUARTER) break;
      const start = toHHMM(slot.start), end = toHHMM(slot.start + span);
      const title = task.title;
      result.push({ blockId: blockId(day, start, title), kind: "task", taskId: task.id, goalId: task.goalId, title, start, end });
      const ends = slot.start + span;
      // After a long deep session the next quarter stays free: a breather, not another task.
      slots = subtractSlots(slots, [{ start: slot.start, end: deep && span >= 60 ? ends + QUARTER : ends }]);
      remaining -= span;
      const afterBreak = ends + QUARTER;
      const capacity = slots.reduce((n, open) => n + Math.max(0, Math.min(open.end, limit) - Math.max(open.start, afterBreak)), 0);
      // A recovery break is preferable, but never let it make a due-today task miss its deadline.
      earliest = task.due?.slice(0, 10) === day && capacity < remaining ? ends : afterBreak;
    }
  }
  return result;
}

const kinds = new Set(["task", "focus", "break", "routine"]);
function validateSuggestions(day: string, raw: unknown, free: FreeSlot[], tasks: Todo[], goalIds: Set<string>, occupied: PlanBlock[], max: number): PlanBlock[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const modelBlocks = raw.slice(0, 60).filter((b): b is Record<string, unknown> => !!b && typeof b === "object" && !Array.isArray(b))
    .sort((a, b) => minuteOf(a.start) - minuteOf(b.start));
  let empty = subtractSlots(free, occupied.map(timesOf));
  const used = usedMinutes(occupied);
  const accepted: PlanBlock[] = [];
  for (const b of modelBlocks) {
    if (accepted.length >= max) break;
    const s = minuteOf(b.start), e = minuteOf(b.end);
    if (s % QUARTER !== 0 || e % QUARTER !== 0 || e - s < QUARTER || !empty.some((slot) => s >= slot.start && e <= slot.end)) continue;
    if (typeof b.kind !== "string" || !kinds.has(b.kind)) continue;
    const kind = b.kind as PlanBlock["kind"];
    const task = typeof b.taskId === "string" ? byId.get(b.taskId) : undefined;
    if ((b.taskId != null && !task) || (kind === "task" && !task) || (task && kind !== "task" && kind !== "focus")) continue;
    if (task && (e > taskDeadline(task, day) || e - s > Math.min(sessionCap(task), uncovered(task, used)))) continue;
    const title = task?.title ?? (typeof b.title === "string" ? b.title.trim().slice(0, 100) : "");
    if (!title) continue;
    const start = toHHMM(s), end = toHHMM(e);
    const goalId = task?.goalId ?? (typeof b.goalId === "string" && goalIds.has(b.goalId) ? b.goalId : undefined);
    accepted.push({ blockId: blockId(day, start, title), kind, taskId: task?.id, goalId, title, start, end });
    if (task) used.set(task.id, (used.get(task.id) ?? 0) + e - s);
    empty = subtractSlots(empty, [{ start: s, end: e }]);
  }
  return accepted;
}

// v6 (Lind: "what I do in a day evolves and wraps around the main goal"): every active goal gets real
// time every day, whether or not the model remembered it. A day's share of the weekly target, else 45 min.
export type PlanGoal = { id: string; title: string; next?: string; weeklyMin?: number };
export const goalDailyMin = (g: Pick<PlanGoal, "weeklyMin">) => (g.weeklyMin ? Math.min(120, Math.max(30, ceilQuarter(g.weeklyMin / 5))) : 45);

// Goals (in order: the main goal first) with no block today get one focus block each, earliest first,
// with a short breather between them. Goals come after deadlines, before the rest of the list.
function placeGoals(day: string, free: FreeSlot[], goals: PlanGoal[], occupied: PlanBlock[], max: number): PlanBlock[] {
  let slots = subtractSlots(free, occupied.map(timesOf));
  const out: PlanBlock[] = [];
  let earliest = 0;
  for (const g of goals) {
    if (out.length >= max || occupied.some((b) => b.goalId === g.id)) continue;
    const want = goalDailyMin(g);
    const open = slots.map((x) => ({ start: Math.max(x.start, earliest), end: x.end })).filter((x) => x.end - x.start >= 30);
    const slot = open.find((x) => x.end - x.start >= want) ?? open.sort((a, b) => b.end - b.start - (a.end - a.start))[0];
    if (!slot) continue;
    const span = floorQuarter(Math.min(want, slot.end - slot.start));
    const start = toHHMM(slot.start), end = toHHMM(slot.start + span);
    const title = (g.next?.trim() || g.title).slice(0, 100);
    out.push({ blockId: blockId(day, start, title), kind: "focus", goalId: g.id, title, start, end });
    slots = subtractSlots(slots, [{ start: slot.start, end: slot.start + span }]);
    earliest = slot.start + span + QUARTER;
  }
  return out;
}

export function draftSchedule(day: string, slots: FreeSlot[], tasks: Todo[], keep: PlanBlock[], goalIds: Set<string>, raw: unknown, goals: PlanGoal[] = []) {
  const must = placementOrder(tasks.filter((t) => t.due?.startsWith(day) || t.priority === 3 || t.source === "mentor"), day);
  const reserved = placeTasks(day, slots, must, keep, MAX_PLAN_BLOCKS);
  const ai = validateSuggestions(day, raw, slots, tasks, goalIds, [...keep, ...reserved], MAX_PLAN_BLOCKS - reserved.length);
  const goalTime = placeGoals(day, slots, goals.filter((g) => goalIds.has(g.id)), [...keep, ...reserved, ...ai], MAX_PLAN_BLOCKS - reserved.length - ai.length);
  const filled = placeTasks(day, slots, placementOrder(tasks, day), [...keep, ...reserved, ...ai, ...goalTime], MAX_PLAN_BLOCKS - reserved.length - ai.length - goalTime.length);
  const blocks = [...keep, ...reserved, ...ai, ...goalTime, ...filled].sort((a, b) => a.start.localeCompare(b.start));
  const used = usedMinutes(blocks);
  return { blocks, fresh: blocks.length - keep.length, ai: ai.length, left: tasks.filter((t) => uncovered(t, used) > 0) };
}
