import { randomUUID } from "node:crypto";
import { tryFileLease } from "@/lib/async-file-lease";
import { syncCalendar } from "@/lib/autopilot";
import { dayString } from "@/lib/calendar";
import { dayItemKey, type DayItem } from "@/lib/day-intake";
import { blocksForIntake, buildDayIntake, DAY_INTAKE_MAX, dayCalendar, dayReviewRows, extractDayItems, validateDayReview } from "@/lib/day-intake-server";
import { guarded } from "@/lib/guard";
import { remember, remembered, validRequestId } from "@/lib/idempotency";
import { activeBlocks, readPlan, savePlanIf } from "@/lib/plan-store";
import { planRevision } from "@/lib/planner-schedule";
import { writePlanNote } from "@/lib/planner";
import { syncDashboardTasks } from "@/lib/task-sync";
import { ticktickConnected } from "@/lib/ticktick";
import { ensureDayTodos, listTodos, type Todo } from "@/lib/todos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const DRAFT = "day-intake-draft", RECEIPT = "day-intake-receipt";
const fail = (error: string, status: number) => Response.json({ error }, { status });
const changed = "Your day changed after this preview. Preview again before saving.";

type SyncState = "synced" | "pending" | "not-connected" | "not-needed";
type Draft = { day: string; tz: string; revision: string; items: DayItem[]; unresolved: string[]; clarifications: string[]; placement: ReturnType<typeof buildDayIntake> };
type Receipt = { day: string; tasks: number; newTasks: number; blocks: number; calendar: SyncState; ticktick: SyncState; vault: boolean; calendarError?: string; ticktickError?: string };
type StoredReceipt = { receipt: Receipt; taskIds: string[] };
type TaskEdit = { index: number; include?: boolean; title?: string; priority?: 1 | 2 | 3 };

function validateTaskEdits(raw: unknown, items: DayItem[]): Map<number, TaskEdit> | { error: string } {
  const edits = new Map<number, TaskEdit>();
  if (raw === undefined) return edits;
  if (!Array.isArray(raw) || raw.length > items.length) return { error: "Invalid task review list." };
  for (const row of raw) {
    if (!row || typeof row !== "object") return { error: "Invalid task edit." };
    const r = row as Record<string, unknown>;
    if (!Number.isInteger(r.index) || (r.index as number) < 0 || (r.index as number) >= items.length || edits.has(r.index as number)) {
      return { error: "A reviewed task was not in the preview, or was included twice." };
    }
    const idx = r.index as number;
    if (items[idx].kind !== "task") return { error: "Only tasks can be edited in the task list." };
    const edit: TaskEdit = { index: idx };
    if (r.include !== undefined) {
      if (typeof r.include !== "boolean") return { error: "Invalid task toggle." };
      edit.include = r.include;
    }
    if (r.title !== undefined) {
      if (typeof r.title !== "string" || !r.title.trim() || r.title.trim().length > 110 || /[\r\n]/.test(r.title)) {
        return { error: "Give each included task a short, single-line title." };
      }
      edit.title = r.title.trim().replace(/\s+/g, " ");
    }
    if (r.priority !== undefined) {
      if (r.priority !== 1 && r.priority !== 2 && r.priority !== 3) return { error: "Invalid task priority." };
      edit.priority = r.priority;
    }
    edits.set(idx, edit);
  }
  return edits;
}

function preview(body: { note?: unknown }) {
  if (typeof body.note !== "string" || !body.note.trim()) return fail("Write or dictate what you want to do today.", 400);
  if (body.note.length > DAY_INTAKE_MAX) return fail("This plan is too long to review in one piece. Split it into two notes; nothing has been saved.", 413);
  return makePreview(body.note.trim());
}
async function makePreview(note: string) {
  const cal = await dayCalendar();
  return showPreview(cal, await extractDayItems(note, cal.today));
}
function showPreview(cal: Awaited<ReturnType<typeof dayCalendar>>, parsed: Awaited<ReturnType<typeof extractDayItems>>) {
  const { items, unresolved, clarifications } = parsed;
  const current = readPlan(cal.today);
  const placement = buildDayIntake(items, cal, current, listTodos());
  const draftId = randomUUID();
  if (items.length) remember(DRAFT, draftId, { day: cal.today, tz: cal.tz, revision: planRevision(current), items, unresolved, clarifications, placement } satisfies Draft);
  return Response.json({
    draftId, day: cal.today, items, unresolved, clarifications, ...placement,
    review: dayReviewRows(items, placement),
    calendarIssue: cal.issue, calendarVerified: cal.verified, calendarConnected: cal.connected,
    ticktickConnected: ticktickConnected(),
  });
}
async function retryPreview(draftId: string) {
  const prior = remembered<Draft>(DRAFT, draftId);
  if (!prior) return fail("This preview expired. Preview your note again.", 409);
  const cal = await dayCalendar();
  if (cal.today !== prior.day) return fail(changed, 409);
  return showPreview(cal, { items: prior.items, unresolved: prior.unresolved ?? [], clarifications: prior.clarifications ?? [] });
}

async function confirm(draftId: string, reviews?: unknown, rawTasks?: unknown) {
  const release = tryFileLease(`day-intake-${draftId}`);
  if (!release) return fail("This save is still running. Try again in a moment.", 409);
  try {
    let calendarAtSave: Awaited<ReturnType<typeof dayCalendar>> | undefined;
    const rawStored = remembered<StoredReceipt | Receipt>(RECEIPT, draftId);
    let stored: StoredReceipt | null = rawStored
      ? ("receipt" in rawStored ? rawStored : { receipt: { ...rawStored, ticktick: rawStored.ticktick ?? "not-needed" }, taskIds: [] })
      : null;
    if (!stored) {
      const draft = remembered<Draft>(DRAFT, draftId);
      if (!draft) return fail("This preview expired. Preview your plan again.", 409);
      const taskEdits = validateTaskEdits(rawTasks, draft.items);
      if ("error" in taskEdits) return fail(taskEdits.error, 400);
      const cal = await dayCalendar();
      calendarAtSave = cal;
      if (cal.today !== draft.day || cal.tz !== draft.tz) return fail(changed, 409);
      const counts = { tasks: 0, added: 0, ids: [] as string[] };
      const current = readPlan(draft.day);
      if (planRevision(current) !== draft.revision) return fail(changed, 409);
      const base = dayReviewRows(draft.items, draft.placement);
      const chosen = reviews === undefined ? base.filter((r) => r.include) : reviews;
      const validate = (snapshot: typeof current) => validateDayReview(chosen, base, draft.items, cal, snapshot, listTodos());
      // Calendar may have changed while the user was editing. Validate the actual edited values
      // rather than silently substituting suggestions, and never write an invalid partial plan.
      const initial = validate(current);
      if ("error" in initial) return fail(initial.error, 409);
      const excludedBlock = initial.blocks.find((b) => taskEdits.get(b.index)?.include === false);
      if (excludedBlock) {
        return fail(`“${excludedBlock.title ?? draft.items[excludedBlock.index].title}” was excluded from tasks — uncheck its time block or include the task.`, 409);
      }
      const requests = draft.items.flatMap((i, index) => {
        if (i.kind !== "task") return [];
        const edit = taskEdits.get(index);
        if (edit?.include === false) return [];
        const itemBlocks = initial.blocks.filter((b) => b.index === index);
        if (i.uncertain && !itemBlocks.length && edit?.include !== true) return [];
        // Keep TickTick task title aligned with an explicit task edit or unambiguous block rename.
        const blockTitles = new Set(itemBlocks.map((b) => b.title).filter((t): t is string => !!t));
        const title = edit?.title ?? (blockTitles.size === 1 ? [...blockTitles][0] : i.title);
        return [{ ...i, title, priority: edit?.priority ?? i.priority, index, key: dayItemKey(title) }];
      });
      let commitError: string | undefined;
      const unchanged = (snapshot: typeof current) => {
        if (dayString(draft.tz) !== draft.day || planRevision(snapshot) !== draft.revision) return false;
        const fresh = buildDayIntake(draft.items, cal, snapshot, listTodos());
        if (JSON.stringify(fresh.related) !== JSON.stringify(draft.placement.related)) return false;
        const result = validate(snapshot);
        if ("error" in result) { commitError = result.error; return false; }
        return true;
      };
      const persistTasks = () => {
        const saved = ensureDayTodos(draft.day, requests, dayItemKey);
        const ids = [...new Set(saved.tasks.map((t) => t.id))];
        counts.tasks = ids.length;
        counts.added = saved.added;
        counts.ids = ids;
        return new Map<number, Todo>(requests.map((r, i) => [r.index, saved.tasks[i]]));
      };
      let vault = false;
      if (initial.blocks.length) {
        const savedPlan = savePlanIf(draft.day, (snapshot) => {
          if (!unchanged(snapshot)) return null;
          return [...activeBlocks(snapshot).map((b) => ({ ...b, blockId: b.id })), ...blocksForIntake(draft.day, draft.items, initial.blocks, persistTasks())];
        }, { tz: draft.tz });
        if (!savedPlan) return fail(commitError ?? changed, 409);
        vault = writePlanNote(draft.day, activeBlocks(savedPlan).map((b) => ({ ...b, blockId: b.id })), savedPlan.summary ?? "Reviewed daily plan", savedPlan.note ?? "");
      } else {
        if (!requests.length) return fail("No actionable tasks or available blocks to save.", 400);
        if (!unchanged(readPlan(draft.day))) return fail(changed, 409);
        persistTasks();
      }
      const receipt: Receipt = {
        day: draft.day,
        tasks: counts.tasks,
        newTasks: counts.added,
        blocks: initial.blocks.length,
        calendar: !initial.blocks.length ? "not-needed" : cal.connected ? "pending" : "not-connected",
        ticktick: !counts.tasks ? "not-needed" : ticktickConnected() ? "pending" : "not-connected",
        vault,
      };
      stored = { receipt, taskIds: counts.ids };
      // Save local receipt before contacting Google or TickTick. A dropped response must never repeat local writes.
      remember(RECEIPT, draftId, stored);
    }
    let receipt = stored.receipt;
    if (receipt.calendar === "pending" || (!calendarAtSave && receipt.calendar === "not-connected")) {
      const cal = calendarAtSave ?? await dayCalendar();
      if (cal.connected && cal.verified && cal.today === receipt.day) {
        const err = await syncCalendar(receipt.day);
        receipt = { ...receipt, calendar: err ? "pending" : "synced", ...(err ? { calendarError: err } : {}) };
        if (!err) delete receipt.calendarError;
        stored = { ...stored, receipt };
        remember(RECEIPT, draftId, stored);
      }
    }
    if (receipt.ticktick === "pending" || (!calendarAtSave && receipt.ticktick === "not-connected")) {
      if (ticktickConnected()) {
        const tt = await syncDashboardTasks({ skipCalendar: true });
        const byId = new Map(listTodos().map((t) => [t.id, t]));
        const missingSync = stored.taskIds.some((id) => {
          const item = byId.get(id);
          return !!item && (!item.ticktick || !!item.ticktick.pending);
        });
        const anyError = Object.values(tt.errors).find(Boolean);
        const relevantErr = tt.busy
          ? "TickTick sync is already running. Retry in a moment."
          : tt.errors.connection
            ?? stored.taskIds.map((id) => tt.errors[id]).find(Boolean)
            ?? (missingSync ? (anyError ?? "Some tasks have not synced to TickTick yet. Retry in a moment.") : undefined);
        receipt = { ...receipt, ticktick: relevantErr ? "pending" : "synced", ...(relevantErr ? { ticktickError: relevantErr } : {}) };
        if (!relevantErr) delete receipt.ticktickError;
        stored = { ...stored, receipt };
        remember(RECEIPT, draftId, stored);
      }
    }
    return Response.json(receipt);
  } finally { release(); }
}

export const POST = guarded(async (req) => {
  const body = (await req.json().catch(() => null)) as { note?: unknown; draftId?: unknown; retryCalendar?: unknown; reviews?: unknown; tasks?: unknown } | null;
  if (!body) return fail("No plan was received.", 400);
  try {
    if (body.draftId === undefined) return await preview(body);
    if (!validRequestId(body.draftId)) return fail("Invalid preview.", 400);
    return body.retryCalendar === true ? await retryPreview(body.draftId) : await confirm(body.draftId, body.reviews, body.tasks);
  } catch {
    return fail("Couldn't finish saving or previewing the plan. Your words are still in the form. Try again.", 500);
  }
});
