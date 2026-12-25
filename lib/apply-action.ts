import type { AssistantAction } from "./assistant";
import { calendarConnected, createEvent } from "./calendar";
import { formatGoalStepLine } from "./goal-bridge";
import { goalById } from "./goals";
import { draftReply } from "./mail-actions";
import { activeBlocks, readPlan, setBlockStatus } from "./plan-store";
import { syncDashboardTasks } from "./task-sync";
import { ticktickConnected } from "./ticktick";
import { finishTodo, scheduleTodo } from "./todo-actions";
import { addTodo } from "./todos";
import { readVisionSafe, withVisionLock, writeVision } from "./vision";

// One proposed action (from the Day assistant or the Buddy), carried out after Lind taps it.
export type Applied = { msg: string; href?: string; link?: string } | { error: string; status: number };

function triggerTickTickSync() {
  if (ticktickConnected()) void syncDashboardTasks({ skipCalendar: true }).catch(() => {});
}

export async function applyAction(day: string, a: AssistantAction): Promise<Applied> {
  const ok = (msg: string, extra: { href?: string; link?: string } = {}): Applied => ({ msg, ...extra });
  const fail = (error: string, status = 400): Applied => ({ error, status });
  switch (a?.type) {
    case "add_task": {
      if (typeof a.title !== "string" || !a.title.trim()) return fail("The task has no title.");
      const validGoal = typeof a.goalId === "string" && a.goalId.trim() ? goalById(a.goalId.trim()) : undefined;
      const t = addTodo({ title: a.title, day, estimateMin: a.estimateMin, priority: a.priority, due: a.due, goalId: validGoal?.id, subtasks: a.subtasks, source: "assistant" });
      triggerTickTickSync();
      return ok(`Added “${t.title}”.`);
    }
    case "schedule": {
      const r = await scheduleTodo(a.taskId, { start: a.start, length: a.length });
      return r.error ? fail(r.error, 409) : ok(`On the plan at ${r.block?.start}${r.calendar ? " and on your calendar" : ""}.`);
    }
    case "done": {
      const r = await finishTodo(a.taskId, true);
      if (r.todo && (!r.todo.ticktick || r.todo.ticktick.pending)) triggerTickTickSync();
      return r.todo ? ok(r.warning ?? `Ticked “${r.todo.title}”.`) : fail("That task is gone.", 404);
    }
    case "move_block": {
      const blk = activeBlocks(readPlan(day)).find((x) => x.id === a.blockId);
      if (!blk) return fail("That block isn't on today's plan.", 404);
      setBlockStatus(day, blk.id, "move");
      return ok(`Moved “${blk.title}” to tomorrow.`);
    }
    case "focus":
      return ok("Opening focus mode.", { href: `/focus?block=${encodeURIComponent(a.blockId)}` });
    case "add_event": {
      if (!a.title?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(a.date ?? "")) return fail("The event needs a title and a date.");
      if (!calendarConnected()) return fail("Google Calendar isn't connected.", 409);
      const timed = /^\d{2}:\d{2}$/.test(a.start ?? "");
      const e = await createEvent({ title: a.title.trim().slice(0, 200), date: a.date, start: timed ? a.start : undefined, end: timed && /^\d{2}:\d{2}$/.test(a.end ?? "") ? a.end : undefined, allDay: !timed });
      return ok(`“${e.title}” is on your calendar${timed ? ` at ${a.start}` : ""}.`);
    }
    case "draft_reply": {
      const r = await draftReply(a.mailId, a.note ?? "");
      return r.ok ? ok("Reply drafted in Gmail — review and send it there.", { link: r.link }) : fail(r.error, 409);
    }
    case "plan_goal": {
      const rawGoalId = typeof a.goalId === "string" ? a.goalId.trim() : "";
      const g = rawGoalId ? goalById(rawGoalId) : undefined;
      if (!g) return fail("That goal wasn't found.", 404);
      const custom = typeof a.note === "string" ? a.note.trim().slice(0, 500) : "";
      const note = custom || formatGoalStepLine(g.next || g.title, 45);
      return ok(`Planning “${g.title}” into today.`, { href: `/calendar?replan=${encodeURIComponent(note)}#plan` });
    }
    case "check_vision": {
      const vid = typeof a.visionId === "string" ? a.visionId.trim() : "";
      if (!vid) return fail("That vision card wasn't found.", 404);
      return withVisionLock(() => {
        const items = readVisionSafe();
        const v = items.find((x) => x.id === vid);
        if (!v) return fail("That vision card wasn't found.", 404);
        if (!v.completed.includes(day)) {
          v.completed.push(day);
          writeVision(items);
        }
        return ok(`Checked in on “${v.title}”.`);
      });
    }
    case "replan":
      return ok("Re-planning the rest of today.", { href: `/calendar?replan=${encodeURIComponent(typeof a.note === "string" ? a.note.slice(0, 500) : "")}#plan` });
    default:
      return fail("Unknown action.");
  }
}
