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
import { ensureDayTodos, listTodos, type Todo } from "@/lib/todos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const DRAFT = "day-intake-draft", RECEIPT = "day-intake-receipt";
const fail = (error: string, status: number) => Response.json({ error }, { status });
const changed = "Your day changed after this preview. Preview again before saving.";

type Draft = { day: string; tz: string; revision: string; items: DayItem[]; unresolved: string[]; clarifications: string[]; placement: ReturnType<typeof buildDayIntake> };
type Receipt = { day: string; tasks: number; newTasks: number; blocks: number; calendar: "synced" | "pending" | "not-connected" | "not-needed"; vault: boolean };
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
  return Response.json({ draftId, day: cal.today, items, unresolved, clarifications, ...placement, review: dayReviewRows(items, placement), calendarIssue: cal.issue, calendarVerified: cal.verified, calendarConnected: cal.connected });
}
async function retryPreview(draftId: string) {
  const prior = remembered<Draft>(DRAFT, draftId);
  if (!prior) return fail("This preview expired. Preview your note again.", 409);
  const cal = await dayCalendar();
  if (cal.today !== prior.day) return fail(changed, 409);
  return showPreview(cal, { items: prior.items, unresolved: prior.unresolved ?? [], clarifications: prior.clarifications ?? [] });
}

async function confirm(draftId: string, reviews?: unknown) {
  const release = tryFileLease(`day-intake-${draftId}`);
  if (!release) return fail("This save is still running. Try again in a moment.", 409);
  try {
    let calendarAtSave: Awaited<ReturnType<typeof dayCalendar>> | undefined;
    let receipt = remembered<Receipt>(RECEIPT, draftId);
    if (!receipt) {
      const draft = remembered<Draft>(DRAFT, draftId);
      if (!draft) return fail("This preview expired. Preview your plan again.", 409);
      const cal = await dayCalendar();
      calendarAtSave = cal;
      if (cal.today !== draft.day || cal.tz !== draft.tz) return fail(changed, 409);
      const counts = { tasks: 0, added: 0 };
      const current = readPlan(draft.day);
      if (planRevision(current) !== draft.revision) return fail(changed, 409);
      const base = dayReviewRows(draft.items, draft.placement);
      const chosen = reviews === undefined ? base.filter((r) => r.include) : reviews;
      const validate = (snapshot: typeof current) => validateDayReview(chosen, base, draft.items, cal, snapshot, listTodos());
      // Calendar may have changed while the user was editing. Validate the actual edited values
      // rather than silently substituting suggestions, and never write an invalid partial plan.
      const initial = validate(current);
      if ("error" in initial) return fail(initial.error, 409);
      const requests = draft.items.flatMap((i, index) => i.kind === "task" && (!i.uncertain || initial.blocks.some((b) => b.index === index)) ? [{ ...i, index, key: dayItemKey(i.title) }] : []);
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
        counts.tasks = new Set(saved.tasks.map((t) => t.id)).size;
        counts.added = saved.added;
        return new Map<number, Todo>(requests.map((r, i) => [r.index, saved.tasks[i]]));
      };
      let vault = false;
      if (initial.blocks.length) {
        const stored = savePlanIf(draft.day, (current) => {
          if (!unchanged(current)) return null;
          return [...activeBlocks(current).map((b) => ({ ...b, blockId: b.id })), ...blocksForIntake(draft.day, draft.items, initial.blocks, persistTasks())];
        }, { tz: draft.tz });
        if (!stored) return fail(commitError ?? changed, 409);
        vault = writePlanNote(draft.day, activeBlocks(stored).map((b) => ({ ...b, blockId: b.id })), stored.summary ?? "Reviewed daily plan", stored.note ?? "");
      } else {
        if (!requests.length) return fail("No actionable tasks or available blocks to save.", 400);
        if (!unchanged(readPlan(draft.day))) return fail(changed, 409);
        persistTasks();
      }
      receipt = { day: draft.day, tasks: counts.tasks, newTasks: counts.added, blocks: initial.blocks.length, calendar: !initial.blocks.length ? "not-needed" : cal.connected ? "pending" : "not-connected", vault };
      // Save local receipt before contacting Google. A dropped response must never repeat local writes.
      remember(RECEIPT, draftId, receipt);
    }
    if (receipt.calendar === "pending" || (!calendarAtSave && receipt.calendar === "not-connected")) {
      const cal = calendarAtSave ?? await dayCalendar();
      if (cal.connected && cal.verified && cal.today === receipt.day) {
        const err = await syncCalendar(receipt.day);
        receipt = { ...receipt, calendar: err ? "pending" : "synced" };
        remember(RECEIPT, draftId, receipt);
      }
    }
    return Response.json(receipt);
  } finally { release(); }
}

export const POST = guarded(async (req) => {
  const body = (await req.json().catch(() => null)) as { note?: unknown; draftId?: unknown; retryCalendar?: unknown; reviews?: unknown } | null;
  if (!body) return fail("No plan was received.", 400);
  try {
    if (body.draftId === undefined) return await preview(body);
    if (!validRequestId(body.draftId)) return fail("Invalid preview.", 400);
    return body.retryCalendar === true ? await retryPreview(body.draftId) : await confirm(body.draftId, body.reviews);
  } catch {
    return fail("Couldn't finish saving or previewing the plan. Your words are still in the form. Try again.", 500);
  }
});
