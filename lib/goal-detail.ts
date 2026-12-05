import { addDays } from "./calendar";
import { goalById, type Goal } from "./goals";
import { OUTCOME, readLog, readMentorDay, readPlanFor, weekOf, type GoalPlan, type MetricEntry, type Order } from "./mentor";
import { activeBlocks, blockMinutes, readPlan } from "./plan-store";
import { listTodos, type Todo } from "./todos";

// Everything one goal's page shows (2026-12-05): the outcome against the straight line, milestones,
// indicators and focus minutes week by week, and the last two weeks of the mentor's orders for it.

export type GoalWeek = { start: string; focusMin: number; indicators: Record<string, number> };
export type GoalOrder = Order & { day: string; done: boolean | null }; // null: not a task, can't tell
export type GoalDetail = {
  goal: Goal;
  plan: GoalPlan | null;
  outcome: { day: string; value: number }[]; // logged levels, oldest first
  weeks: GoalWeek[]; // oldest first, the current week last
  orders: GoalOrder[]; // newest first
  open: Todo[]; // open tasks tied to it
};

export function goalDetail(id: string, today: string, { weeks = 8, orderDays = 14 }: { weeks?: number; orderDays?: number } = {}): GoalDetail | null {
  const goal = goalById(id);
  if (!goal) return null;
  const plan = readPlanFor(goal.id);
  const log: MetricEntry[] = readLog().filter((e) => e.goalId === goal.id);
  const todos = listTodos();
  const byId = new Map(todos.map((t) => [t.id, t]));

  const monday = weekOf(today)[0];
  const starts = Array.from({ length: weeks }, (_, i) => addDays(monday, (i - weeks + 1) * 7));
  const countedTasks = new Set<string>();
  const out: GoalWeek[] = starts.map((start) => {
    let focusMin = 0;
    for (let d = 0; d < 7; d++) {
      const day = addDays(start, d);
      if (day > today) break;
      for (const b of activeBlocks(readPlan(day))) {
        if (b.goalId !== goal.id || b.status !== "done") continue;
        focusMin += blockMinutes(b);
        if (b.taskId) countedTasks.add(b.taskId);
      }
    }
    const indicators: Record<string, number> = {};
    for (const e of log) if (e.key !== OUTCOME && e.day >= start && e.day <= addDays(start, 6)) indicators[e.key] = (indicators[e.key] ?? 0) + e.value;
    return { start, focusMin, indicators };
  });
  // A finished task tied to the goal counts its estimate in the week it was ticked, unless a done block
  // for it already counted the real minutes (same rule as the Coach's weekly bar).
  for (const t of todos) {
    if (!t.done || t.goalId !== goal.id || !t.doneAt || countedTasks.has(t.id)) continue;
    const day = t.doneAt.slice(0, 10);
    const w = out.find((x) => day >= x.start && day <= addDays(x.start, 6));
    if (w) w.focusMin += t.estimateMin;
  }

  const orders: GoalOrder[] = [];
  for (let i = 0; i < orderDays; i++) {
    const day = addDays(today, -i);
    for (const o of readMentorDay(day)?.orders ?? []) {
      if (o.goalId !== goal.id) continue;
      const t = o.todoId ? byId.get(o.todoId) : undefined;
      orders.push({ ...o, day, done: t ? t.done : null });
    }
  }

  const outcome = log
    .filter((e) => e.key === OUTCOME)
    .sort((a, z) => a.day.localeCompare(z.day) || a.at.localeCompare(z.at)) // a value back-filled for an earlier day sits on that day
    .map((e) => ({ day: e.day, value: e.value }));

  return { goal, plan, outcome, weeks: out, orders, open: todos.filter((t) => !t.done && t.goalId === goal.id) };
}
