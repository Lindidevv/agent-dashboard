import fs from "node:fs";
import path from "node:path";
import { addDays, dayString, type PlanBlock } from "./calendar";

import { withLock } from "./file-lock";
import { linkPlanTasks } from "./plan-tasks";
import { dataDir, userTz } from "./tenant";
import { listTodos } from "./todos";

// The authoritative record of what Lind planned and what actually happened, one JSON file per day.
// The vault note and the Google Calendar events are mirrors: replanning rewrites those, so ticks and
// statuses must never live there. `data/plans/<day>.json` is the source of truth.

export type BlockStatus = "planned" | "running" | "done" | "blocked" | "moved" | "dropped";

export type StoredBlock = {
  id: string;
  start: string;
  end: string;
  title: string;
  kind: PlanBlock["kind"];
  goalId?: string;
  taskId?: string;
  projectId?: string;
  status: BlockStatus;
  movedTo?: string;
  // Goggins mode (v5.2): a block missed and put into free time later the same day, and its new copy.
  rescheduledTo?: string;
  rescheduledFrom?: string;
  // Strict blocks (v5.4): a missed block he dropped, and the reason he gave for it.
  excuse?: string;
  updatedAt?: string;
  // v6: a block Lind placed himself (by hand or a time he said). Re-plans flow around it, never move it.
  pinned?: boolean;
  // Coach (v4): when work really started/ended, and the check-ins answered during the block.
  startedAt?: string;
  doneAt?: string;
  checkins?: Checkin[];
};

export type Mood = "on-track" | "stuck" | "distracted";
export type Checkin = { at: string; mood: Mood; note?: string };

export type DayPlan = {
  day: string;
  tz?: string;
  summary?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
  blocks: StoredBlock[];
};

export type PlanStats = {
  weekDays: number; // days this week with a plan
  weekTotal: number; // blocks that were scheduled this week
  weekDone: number;
  percent: number; // ticked / scheduled for the week
  streak: number; // consecutive days with at least one tick
  todayDone: number;
  todayTotal: number;
};

const plansDir = () => path.join(dataDir(), "plans");
const dayFile = (day: string) => path.join(plansDir(), `${day}.json`);
const active = (b: StoredBlock) => b.status !== "dropped" && b.status !== "moved";

export function blockId(day: string, start: string, title: string): string {
  const slug =
    title
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "block";
  return `${day}-${start.replace(":", "")}-${slug}`;
}

function clean(raw: Partial<DayPlan> | null): DayPlan | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.blocks)) return null;
  const statuses: BlockStatus[] = ["planned", "running", "done", "blocked", "moved", "dropped"];
  return {
    day: String(raw.day ?? ""),
    tz: raw.tz,
    summary: raw.summary,
    note: raw.note,
    createdAt: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
    blocks: raw.blocks
      .filter((b) => b && /^\d{2}:\d{2}$/.test(b.start ?? "") && /^\d{2}:\d{2}$/.test(b.end ?? "") && b.title)
      .map((b) => ({
        id: String(b.id ?? blockId(raw.day ?? "", b.start!, b.title!)),
        start: b.start!,
        end: b.end!,
        title: String(b.title).slice(0, 200),
        kind: (["task", "focus", "break", "routine"] as const).includes(b.kind as PlanBlock["kind"]) ? (b.kind as PlanBlock["kind"]) : "task",
        goalId: b.goalId || undefined,
        taskId: b.taskId || undefined,
        projectId: b.projectId || undefined,
        status: statuses.includes(b.status as BlockStatus) ? (b.status as BlockStatus) : "planned",
        movedTo: b.movedTo || undefined,
        rescheduledTo: b.rescheduledTo || undefined,
        rescheduledFrom: b.rescheduledFrom || undefined,
        excuse: b.excuse ? String(b.excuse).slice(0, 300) : undefined,
        updatedAt: b.updatedAt || undefined,
        startedAt: b.startedAt || undefined,
        doneAt: b.doneAt || undefined,
        pinned: b.pinned === true || undefined,
        // Older files have no check-ins; anything malformed is dropped.
        checkins: Array.isArray(b.checkins) ? b.checkins.filter((c) => c?.at && ["on-track", "stuck", "distracted"].includes(c?.mood)).slice(-20) : undefined,
      })),
  };
}

export function readPlan(day: string): DayPlan | null {
  try {
    return clean(JSON.parse(fs.readFileSync(dayFile(day), "utf8")));
  } catch {
    return null;
  }
}

function writePlan(plan: DayPlan) {
  plan.updatedAt = new Date().toISOString();
  fs.mkdirSync(plansDir(), { recursive: true });
  const file = dayFile(plan.day);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(plan, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

// Replanning: match by stable id so a ticked block stays ticked. Blocks that vanished from the new
// plan are kept as "dropped" history (a done block stays done, so the week's numbers stay honest).
// meta.replaceFrom (HH:MM): planned, unpinned blocks from then on that the new plan leaves out were only
// the planner's guesses — they are removed, not kept as "dropped" history (which reads as missed).
type SaveMeta = { tz?: string; summary?: string; note?: string; replaceFrom?: string };
function savePlanUnlocked(day: string, blocks: PlanBlock[], meta: SaveMeta = {}): DayPlan {
  const prev = readPlan(day);
  const before = new Map((prev?.blocks ?? []).map((b) => [b.id, b]));
  const seen = new Set<string>();
  const next: StoredBlock[] = [];
  for (const b of linkPlanTasks(day, blocks)) {
    let id = b.blockId?.trim() || blockId(day, b.start, b.title);
    const base = id;
    let n = 2;
    while (seen.has(id)) id = `${base}-${n++}`;
    seen.add(id);
    const old = before.get(id);
    next.push({
      id,
      start: b.start,
      end: b.end,
      title: b.title,
      kind: b.kind,
      goalId: b.goalId || undefined,
      taskId: b.taskId || undefined,
      projectId: b.projectId || undefined,
      // Done / blocked / running survive a replan. A moved block that reappears is deliberately re-added.
      status: old && old.status !== "dropped" && old.status !== "moved" ? old.status : "planned",
      movedTo: old?.movedTo,
      rescheduledTo: old?.rescheduledTo,
      rescheduledFrom: old?.rescheduledFrom,
      excuse: old?.excuse,
      updatedAt: old?.updatedAt,
      startedAt: old?.startedAt,
      doneAt: old?.doneAt,
      checkins: old?.checkins,
      pinned: old?.pinned || b.pinned,
    });
  }
  for (const old of prev?.blocks ?? []) {
    if (seen.has(old.id) || old.status === "dropped") continue;
    if (meta.replaceFrom && old.status === "planned" && !old.pinned && !old.startedAt && old.start >= meta.replaceFrom) continue;
    next.push({ ...old, status: old.status === "done" ? "done" : "dropped" });
  }
  next.sort((a, z) => a.start.localeCompare(z.start));
  const plan: DayPlan = {
    day,
    tz: meta.tz ?? prev?.tz,
    summary: meta.summary ?? prev?.summary,
    note: meta.note ?? prev?.note,
    createdAt: prev?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    blocks: next,
  };
  writePlan(plan);
  return plan;
}

export type BlockAction = "start" | "done" | "blocked" | "planned" | "move";

// Start / Done / Blocked / Move. Move carries the block to tomorrow at the same time and leaves a
// tombstone in today's file, so today's consistency numbers aren't inflated by it.
function setBlockStatusUnlocked(day: string, id: string, action: BlockAction): DayPlan | null {
  const plan = readPlan(day);
  const block = plan?.blocks.find((b) => b.id === id);
  if (!plan || !block) return null;
  const at = new Date().toISOString();
  if (action === "move") {
    const tomorrow = addDays(day, 1);
    const next = readPlan(tomorrow) ?? {
      day: tomorrow,
      tz: plan.tz,
      summary: `Moved from ${day}`,
      createdAt: at,
      updatedAt: at,
      blocks: [],
    };
    const moved: StoredBlock = {
      ...block,
      id: blockId(tomorrow, block.start, block.title),
      status: "planned",
      movedTo: undefined,
      updatedAt: at,
    };
    // A same-title block already there keeps both, with a fresh id.
    const base = moved.id;
    let n = 2;
    while (next.blocks.some((b) => b.id === moved.id)) moved.id = `${base}-${n++}`;
    next.blocks = [...next.blocks, moved].sort((a, z) => a.start.localeCompare(z.start));
    writePlan(next);
    block.status = "moved";
    block.movedTo = tomorrow;
  } else {
    if (action === "start") pauseOthers(plan, block.id);
    block.status = action === "start" ? "running" : action;
    if (action === "start") block.startedAt ??= at;
    if (action === "done") {
      block.doneAt = at;
      block.startedAt ??= at;
    }
    if (action === "planned") block.doneAt = undefined;
  }
  block.updatedAt = at;
  writePlan(plan);
  return plan;
}

// A task completed on or before this date closes unused reservations without rewriting
// history or pretending there was a work session. Reopening it restores its reservations.
export function taskCompletions(day: string): Map<string, number> {
  const tz = userTz();
  return new Map(listTodos().flatMap((t) => {
    const at = Date.parse(t.doneAt ?? "");
    return t.done && Number.isFinite(at) && dayString(tz, new Date(at)) <= day ? [[t.id, at] as const] : [];
  }));
}

export function isClosedReservation(b: StoredBlock, closed: Pick<ReadonlyMap<string, number>, "has">): boolean {
  return b.status !== "done" && !!b.taskId && closed.has(b.taskId);
}

export function activeBlocks(plan: DayPlan | null): StoredBlock[] {
  if (!plan) return [];
  const closed = plan.blocks.some((b) => b.taskId) ? taskCompletions(plan.day) : new Map<string, number>();
  return plan.blocks.filter((b) => active(b) && !isClosedReservation(b, closed));
}

function daysOfWeek(day: string): string[] {
  const d = new Date(`${day}T12:00:00Z`);
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday.toISOString().slice(0, 10), i));
}

export function planStats(day: string): PlanStats {
  const week = daysOfWeek(day);
  let weekDays = 0;
  let weekTotal = 0;
  let weekDone = 0;
  for (const d of week) {
    const plan = readPlan(d);
    const blocks = activeBlocks(plan);
    if (blocks.length) weekDays++;
    weekTotal += blocks.length;
    weekDone += blocks.filter((b) => b.status === "done").length;
  }
  const today = readPlan(day);
  const todayBlocks = activeBlocks(today);
  // A day counts toward the streak once anything on it was ticked. Today with nothing ticked yet is
  // skipped rather than breaking the streak — the day isn't over.
  let streak = 0;
  for (let i = 0; i < 366; i++) {
    const d = i === 0 ? day : addDays(day, -i);
    const blocks = activeBlocks(readPlan(d));
    const ticked = blocks.some((b) => b.status === "done");
    if (ticked) streak++;
    else if (i > 0) break;
  }
  return {
    weekDays,
    weekTotal,
    weekDone,
    percent: weekTotal ? Math.round((weekDone / weekTotal) * 100) : 0,
    streak,
    todayDone: todayBlocks.filter((b) => b.status === "done").length,
    todayTotal: todayBlocks.length,
  };
}

// ---- Coach (v4) -----------------------------------------------------------------------------------

// Only one block runs at a time: starting one puts any other running block back to "planned".
function pauseOthers(plan: DayPlan, keep: string) {
  for (const b of plan.blocks) if (b.status === "running" && b.id !== keep) b.status = "planned";
}

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// A block added by hand ("Focus on this now", "Plan into today"): placed at `start`, `length` minutes.
function addBlockUnlocked(day: string, b: Parameters<typeof addBlock>[1], current = readPlan(day)): StoredBlock {
  const at = new Date().toISOString();
  const plan = current ?? { day, createdAt: at, updatedAt: at, blocks: [] };
  const start = mins(b.start);
  const block: StoredBlock = {
    id: blockId(day, b.start, b.title),
    start: b.start,
    end: hhmm(Math.min(start + Math.max(10, Math.min(240, b.length)), 23 * 60 + 59)),
    title: b.title.slice(0, 200),
    kind: b.kind ?? "focus",
    goalId: b.goalId,
    taskId: linkPlanTasks(day, [{ blockId: "", start: b.start, end: hhmm(start + b.length), title: b.title, kind: b.kind ?? "focus", taskId: b.taskId, goalId: b.goalId }])[0].taskId,
    status: b.status ?? "planned",
    updatedAt: at,
    startedAt: b.status === "running" ? at : undefined,
    // Blocks added one at a time are his (a button, a time he said); the planner writes through savePlan.
    pinned: b.pinned ?? true,
  };
  const base = block.id;
  let n = 2;
  while (plan.blocks.some((x) => x.id === block.id)) block.id = `${base}-${n++}`;
  if (block.status === "running") pauseOthers(plan, block.id);
  plan.blocks = [...plan.blocks, block].sort((a, z) => a.start.localeCompare(z.start));
  writePlan(plan);
  return block;
}

// "Shrink it": the block becomes a 25-minute start from now — the smallest step that still counts.
function shrinkBlockUnlocked(day: string, id: string, nowHHMM: string, length = 25): DayPlan | null {
  const plan = readPlan(day);
  const block = plan?.blocks.find((b) => b.id === id);
  if (!plan || !block) return null;
  block.start = nowHHMM;
  block.end = hhmm(Math.min(mins(nowHHMM) + length, 23 * 60 + 59));
  pauseOthers(plan, block.id);
  block.status = "running";
  block.startedAt = new Date().toISOString();
  block.updatedAt = block.startedAt;
  plan.blocks.sort((a, z) => a.start.localeCompare(z.start));
  writePlan(plan);
  return plan;
}

function addCheckinUnlocked(day: string, id: string, mood: Mood, note?: string): DayPlan | null {
  const plan = readPlan(day);
  const block = plan?.blocks.find((b) => b.id === id);
  if (!plan || !block) return null;
  block.checkins = [...(block.checkins ?? []), { at: new Date().toISOString(), mood, note: note?.trim().slice(0, 300) || undefined }].slice(-20);
  block.updatedAt = new Date().toISOString();
  writePlan(plan);
  return plan;
}

// Minutes a block really counted for: actual start→done when known, else its planned length.
export function blockMinutes(b: StoredBlock): number {
  if (b.startedAt && b.doneAt) {
    const m = Math.round((Date.parse(b.doneAt) - Date.parse(b.startedAt)) / 60_000);
    // Started and ticked at once = no focus; only a missing or broken interval falls back to the plan.
    if (m >= 0 && m < 600) return m;
  }
  return Math.max(0, mins(b.end) - mins(b.start));
}

export { addDays as shiftDay, daysOfWeek };

export function savePlan(day: string, blocks: PlanBlock[], meta: SaveMeta = {}): DayPlan {
  return withLock("plans", () => savePlanUnlocked(day, blocks, meta));
}

export function setBlockStatus(day: string, id: string, action: BlockAction): DayPlan | null {
  return withLock("plans", () => setBlockStatusUnlocked(day, id, action));
}

export function addBlock(day: string, b: { start: string; length: number; title: string; goalId?: string; taskId?: string; kind?: StoredBlock["kind"]; status?: BlockStatus; pinned?: boolean }): StoredBlock {
  return withLock("plans", () => addBlockUnlocked(day, b));
}

// Check and reserve in one critical section, even when two tabs book the same gap.
export function reserveFocus(day: string, block: { title: string; start: string; length: number; goalId?: string }) {
  return withLock("plans", () => {
    const current = readPlan(day);
    if (!current && fs.existsSync(dayFile(day))) throw new Error("Could not read the plan.");
    const start = mins(block.start);
    if (activeBlocks(current).some(b => mins(b.start) < start + block.length && mins(b.end) > start)) return null;
    return addBlockUnlocked(day, block, current);
  });
}

export function shrinkBlock(day: string, id: string, nowHHMM: string, length = 25): DayPlan | null {
  return withLock("plans", () => shrinkBlockUnlocked(day, id, nowHHMM, length));
}

export function addCheckin(day: string, id: string, mood: Mood, note?: string): DayPlan | null {
  return withLock("plans", () => addCheckinUnlocked(day, id, mood, note));
}

// Undo of a block added by voice ("Say it"): gone entirely, not a tombstone — it was never really planned.
export function removeBlock(day: string, id: string): boolean {
  return withLock("plans", () => {
    const plan = readPlan(day);
    if (!plan?.blocks.some((b) => b.id === id)) return false;
    writePlan({ ...plan, blocks: plan.blocks.filter((b) => b.id !== id), updatedAt: new Date().toISOString() });
    return true;
  });
}

// Goggins mode: a block that came and went without being started is put into free time later the same
// day — once. The original stays as a "moved" tombstone (so the mirror still counts the miss) pointing at
// its new copy. Returns the new block, or null if it's gone, was started, or was already rescheduled.
// v5.4: `to` puts it on another day (yesterday's missed block, back into today), and a block that was
// already put back once may be put back again only by his own hand (`again`) — never by the runner.
export function rescheduleBlock(day: string, id: string, start: string, to = day, again = false): StoredBlock | null {
  return withLock("plans", () => {
    const plan = readPlan(day);
    const old = plan?.blocks.find((b) => b.id === id);
    if (!plan || !old || old.status !== "planned" || old.startedAt || old.rescheduledTo || (old.rescheduledFrom && !again)) return null;
    const block = addBlockUnlocked(to, { start, length: mins(old.end) - mins(old.start), title: old.title, goalId: old.goalId, taskId: old.taskId, kind: old.kind });
    const at = new Date().toISOString();
    const target = readPlan(to)!;
    const now = target.blocks.find((b) => b.id === block.id)!;
    now.rescheduledFrom = id;
    if (to !== day) writePlan(target);
    const source = to === day ? target : readPlan(day)!;
    const was = source.blocks.find((b) => b.id === id)!;
    was.status = "moved";
    was.movedTo = to;
    was.rescheduledTo = block.id;
    was.updatedAt = at;
    writePlan(source);
    return { ...now };
  });
}

// Strict blocks (v5.4): a missed block he chose to let go — dropped, with the reason on the record.
// Only a block that's still owed (planned, never started, not already moved on) can be dropped this way.
export function dropMissed(day: string, id: string, reason: string): StoredBlock | null {
  const why = reason.replace(/\s+/g, " ").trim().slice(0, 300);
  if (why.length < 8) return null;
  return withLock("plans", () => {
    const plan = readPlan(day);
    const b = plan?.blocks.find((x) => x.id === id);
    if (!plan || !b || b.status !== "planned" || b.startedAt || b.rescheduledTo) return null;
    b.status = "dropped";
    b.excuse = why;
    b.updatedAt = new Date().toISOString();
    writePlan(plan);
    return { ...b };
  });
}

// Undo (Autopilot): put a day's plan file back exactly as it was before a step, or remove it if there
// was none.
export function restorePlan(day: string, plan: DayPlan | null) {
  withLock("plans", () => {
    if (plan) writePlan({ ...plan, day });
    else fs.rmSync(dayFile(day), { force: true });
  });
}

// Save a plan only if it still makes sense against the plan as it is now, under the lock: `guard` sees
// the current file and returns the blocks to save (adjusted), or null to leave it alone. Autopilot uses
// this so a block Lind started or added while Sol was thinking is never lost.
export function savePlanIf(day: string, guard: (current: DayPlan | null) => PlanBlock[] | null, meta: SaveMeta = {}): DayPlan | null {
  return withLock("plans", () => {
    const blocks = guard(readPlan(day));
    return blocks ? savePlanUnlocked(day, blocks, meta) : null;
  });
}
