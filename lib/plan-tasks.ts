import type { PlanBlock } from "./calendar";
import { addTodo, listTodos, similarTitle } from "./todos";

// A work block reserves time for a real task. Routines, breaks and appointments are not task work.
// Replanning reuses the task, even if the work is split into several sessions.
export function linkPlanTasks(day: string, blocks: PlanBlock[]): PlanBlock[] {
  return blocks.map((b) => {
    if (b.kind === "break" || b.kind === "routine") return { ...b, taskId: undefined };
    if (b.taskId) {
      // A deleted task must not be resurrected by replanning an old reservation.
      return listTodos().some((t) => t.id === b.taskId) ? b : { ...b, taskId: undefined, kind: "focus" };
    }
    if (b.kind !== "task" && b.kind !== "focus") return b;
    // 2026-12-07: the planner rewords titles ("Clinic website — finish signup and deploy" for "Work on
    // the clinic website: finish signup, deploy"), so an exact match missed and every plan made a
    // second copy of the task. Same title first, then a similar one among the open tasks up to today.
    const open = listTodos().filter((t) => !t.done && t.day <= day);
    const key = b.title.trim().toLowerCase();
    const found = open.find((t) => t.day === day && t.title.trim().toLowerCase() === key) ?? open.find((t) => similarTitle(t.title, b.title));
    // A focus block is goal time: it links to a task it clearly is, but never creates one.
    if (b.kind === "focus") return found ? { ...b, taskId: found.id } : b;
    const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
    const task = found ?? addTodo({ title: b.title, day, estimateMin: Math.max(5, minutes(b.end) - minutes(b.start)), goalId: b.goalId, source: "assistant" });
    return { ...b, taskId: task.id };
  });
}
