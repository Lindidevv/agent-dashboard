import { NextResponse } from "next/server";
import { agenda, calendarConnected, calendarReadable, dayString, replacePlan, type PlanBlock } from "@/lib/calendar";
import { guarded } from "@/lib/guard";
import { activeBlocks, blockId, savePlanIf } from "@/lib/plan-store";
import { freeSlots, writePlanNote } from "@/lib/planner";
import { freePlanningSlots, MAX_PLAN_BLOCKS, minuteOf, planRevision, protectedPlanBlocks, taskDeadline, timesOf } from "@/lib/planner-schedule";
import { userTz } from "@/lib/tenant";
import { listTodos } from "@/lib/todos";

const stale = "Today changed since this draft. Try again to make a fresh plan.";
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
const kinds: PlanBlock["kind"][] = ["task", "focus", "break", "routine"];

function readBlocks(raw: unknown, day: string): PlanBlock[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_PLAN_BLOCKS) return;
  const blocks: PlanBlock[] = [];
  for (const x of raw) {
    if (!x || typeof x.start !== "string" || !hhmm.test(x.start) || typeof x.end !== "string" || !hhmm.test(x.end)
      || x.end <= x.start || (!x.pinned && (minuteOf(x.end) - minuteOf(x.start) < 15 || minuteOf(x.start) % 15 || minuteOf(x.end) % 15))
      || (x.pinned !== undefined && typeof x.pinned !== "boolean")
      || typeof x.title !== "string" || !x.title.trim() || x.title.trim().length > 200 || !kinds.includes(x.kind)
      || (x.taskId !== undefined && (typeof x.taskId !== "string" || !x.taskId || x.taskId.length > 100))
      || (x.goalId !== undefined && (typeof x.goalId !== "string" || !x.goalId || x.goalId.length > 100))
      || (x.kind === "task" && !x.taskId) || ((x.kind === "break" || x.kind === "routine") && x.taskId)) return;
    const title = x.title.trim();
    // IDs are derived server-side. A client-supplied ID must not overwrite a protected old session.
    blocks.push({ blockId: blockId(day, x.start, title), start: x.start, end: x.end, title, kind: x.kind, taskId: x.taskId, goalId: x.goalId, ...(x.pinned ? { pinned: true } : {}) });
  }
  return blocks.sort((a, b) => a.start.localeCompare(b.start));
}

// Only an unchanged draft can replace the unstarted part of today's plan. Recheck the calendar
// immediately before taking the plan lock, and preserve real work and history inside that lock.
async function POST_(request: Request) {
  const b = (await request.json().catch(() => null)) as { day?: unknown; tz?: unknown; baseRevision?: unknown; blocks?: unknown; summary?: unknown; note?: unknown } | null;
  if (typeof b?.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.day)) return bad("Nothing to apply.");
  const day = b.day;
  const blocks = readBlocks(b.blocks, day);
  if (!blocks) return bad(`A plan needs 1–${MAX_PLAN_BLOCKS} valid blocks.`);
  if (typeof b.baseRevision !== "string" || !/^[0-9a-f]{64}$/.test(b.baseRevision)) return bad(stale, 409);
  if (blocks.some((block, i) => i > 0 && block.start < blocks[i - 1].end)) return bad("Two proposed blocks overlap. Try again.");
  const note = typeof b.note === "string" ? b.note.slice(0, 2000) : "";
  const summary = typeof b.summary === "string" ? b.summary.slice(0, 1500) : "";
  const tz = userTz();
  let calendar: Awaited<ReturnType<typeof agenda>> = { today: dayString(tz), tz, events: [] };
  if (calendarReadable()) {
    try {
      calendar = await agenda(1, { strict: true });
    } catch {
      return bad("Calendar appointments could not be verified. Nothing was changed.", 409);
    }
  }
  if (calendar.today !== day || (typeof b.tz === "string" && b.tz !== calendar.tz)) return bad(stale, 409);

  try {
    const stored = savePlanIf(day, (current) => {
      const now = new Date();
      if (dayString(calendar.tz, now) !== day || planRevision(current) !== b.baseRevision) return null;
      const protect = protectedPlanBlocks(current, now, calendar.tz);
      const occupation = protect.map(timesOf);
      const slots = freeSlots(calendar, now, occupation.map(({start,end}) => ({ s: start, e: end })));
      const exactSlots = blocks.some((block) => block.pinned) ? freePlanningSlots(calendar, now, occupation, "00:00", "23:59", true) : slots;
      const tasks = new Map(listTodos().map((t) => [t.id, t]));
      const protectedIds = new Set(protect.map((t) => t.blockId));
      for (const block of blocks) {
        const { start, end } = timesOf(block);
        if (protectedIds.has(block.blockId) || !(block.pinned ? exactSlots : slots).some((slot) => start >= slot.start && end <= slot.end)) return null;
        if (block.taskId) {
          const task = tasks.get(block.taskId);
          if (!task || task.done || (task.day !== day && task.due?.slice(0, 10) !== day) || end > taskDeadline(task, day)) return null;
        }
      }
      return [...protect, ...blocks];
    }, { tz: calendar.tz, summary, note });
    if (!stored) return bad(stale, 409);
    const linked = activeBlocks(stored).map((x) => ({ ...x, blockId: x.id }));
    const vault = writePlanNote(day, linked, summary, note);
    if (!calendarConnected()) return NextResponse.json({ ok: true, vault, calendar: false });
    try {
      await replacePlan(day, linked);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const hint = /insufficient|scope|permission/i.test(msg) ? " Reconnect Google Calendar with permission to add events." : "";
      return NextResponse.json({ ok: false, error: msg + hint, stored: true, vault }, { status: 500 });
    }
    return NextResponse.json({ ok: true, vault, calendar: true });
  } catch (err) {
    return bad(err instanceof Error ? err.message : String(err), 500);
  }
}

export const POST = guarded(POST_);
