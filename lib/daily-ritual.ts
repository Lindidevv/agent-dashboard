import { addDays, dayString } from "./calendar";
import { formatGoalStepLine } from "./goal-bridge";
import { hasDoneHabit, listHabits } from "./habits";
import { journalWritten } from "./journal";
import { blockMinutes, readPlan, type StoredBlock } from "./plan-store";
import { userTz } from "./tenant";
import { listTodos, todosFor } from "./todos";
import { readVisionSafe } from "./vision";

export type RitualPillarKey = "vision" | "plan" | "focus" | "reflect";

export type RitualPillar = {
  key: RitualPillarKey;
  label: string;
  detail: string;
  done: boolean;
  partial?: boolean;
  href: string;
};

export type RhythmDay = {
  day: string;
  score: number; // 0..4 pillars completed
  active: boolean;
};

export type CarryOverTask = {
  id: string;
  title: string;
  day: string;
  estimateMin: number;
  priority: 0 | 1 | 2 | 3;
  goalId?: string;
  stepLine: string;
};

export type DailyRitual = {
  day: string;
  pillars: RitualPillar[];
  completedPillars: number;
  streak: number;
  last14: RhythmDay[];
  carryOver: CarryOverTask[];
};

type DaySignals = {
  visionChecked: number;
  blocks: StoredBlock[];
  nonBreakBlocks: StoredBlock[];
  doneBlocks: StoredBlock[];
  focusMin: number;
  reflected: boolean;
  score: number;
  active: boolean;
};

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/**
 * Summarizes today's 4 consistency pillars (Vision, Plan, Focus, Reflect),
 * consecutive active-day streak, 14-day consistency rhythm, and unfinished
 * overdue tasks ready to carry into today's plan.
 */
export function dailyRitual(today: string, tz = userTz()): DailyRitual {
  const visions = readVisionSafe();
  const todos = listTodos();
  const habits = listHabits();

  const doneTodoDays = new Set<string>();
  const completedTaskDay = new Map<string, string>();
  for (const t of todos) {
    if (!t.done || !t.doneAt) continue;
    const ms = Date.parse(t.doneAt);
    const doneDay = Number.isFinite(ms) ? dayString(tz, new Date(ms)) : t.doneAt.slice(0, 10);
    doneTodoDays.add(doneDay);
    completedTaskDay.set(t.id, doneDay);
  }

  const cache = new Map<string, DaySignals>();

  function daySignals(day: string): DaySignals {
    const cached = cache.get(day);
    if (cached) return cached;

    const visionChecked = visions.filter((v) => v.completed.includes(day)).length;
    const rawBlocks = readPlan(day)?.blocks ?? [];
    const blocks = rawBlocks.filter((b) => {
      if (b.status === "dropped" || b.status === "moved") return false;
      if (b.status !== "done" && b.taskId) {
        const doneOn = completedTaskDay.get(b.taskId);
        if (doneOn && doneOn <= day) return false;
      }
      return true;
    });
    const nonBreakBlocks = blocks.filter((b) => b.kind !== "break");
    const doneBlocks = nonBreakBlocks.filter((b) => b.status === "done");
    const focusMin = doneBlocks.reduce((sum, b) => sum + blockMinutes(b), 0);
    const reflected = journalWritten(day);

    // Align pillar completion with the 14-day score: Vision counts once every vision
    // on the board is checked in for that day, while any check-in still marks the day active.
    const visionFull = visions.length > 0 && visionChecked === visions.length;
    const visionAny = visionChecked > 0;
    const hitPlan = nonBreakBlocks.length > 0;
    const hitFocus = doneBlocks.length > 0 || focusMin > 0;
    const score = (visionFull ? 1 : 0) + (hitPlan ? 1 : 0) + (hitFocus ? 1 : 0) + (reflected ? 1 : 0);

    const active =
      score > 0 ||
      visionAny ||
      doneTodoDays.has(day) ||
      hasDoneHabit(day, habits);

    const sig: DaySignals = { visionChecked, blocks, nonBreakBlocks, doneBlocks, focusMin, reflected, score, active };
    cache.set(day, sig);
    return sig;
  }

  const todaySig = daySignals(today);

  const visionDone = visions.length > 0 && todaySig.visionChecked === visions.length;
  const visionPartial = visions.length > 0 && todaySig.visionChecked > 0 && todaySig.visionChecked < visions.length;

  const pillars: RitualPillar[] = [
    {
      key: "vision",
      label: "Vision",
      detail: visions.length === 0
        ? "Pin a target"
        : `${todaySig.visionChecked}/${visions.length} checked in`,
      done: visionDone,
      partial: visionPartial,
      href: "/calendar#vision",
    },
    {
      key: "plan",
      label: "Plan",
      detail: todaySig.nonBreakBlocks.length > 0
        ? `${todaySig.nonBreakBlocks.length} block${todaySig.nonBreakBlocks.length === 1 ? "" : "s"} set`
        : "Plan today",
      done: todaySig.nonBreakBlocks.length > 0,
      href: "/calendar#plan",
    },
    {
      key: "focus",
      label: "Focus",
      detail: todaySig.doneBlocks.length > 0
        ? `${todaySig.doneBlocks.length}/${Math.max(1, todaySig.nonBreakBlocks.length)} done · ${fmtMin(todaySig.focusMin)}`
        : todaySig.nonBreakBlocks.length > 0
          ? "Start first block"
          : "No focus yet",
      done: todaySig.doneBlocks.length > 0 || todaySig.focusMin > 0,
      href: "/focus",
    },
    {
      key: "reflect",
      label: "Reflect",
      detail: todaySig.reflected ? "Journal logged" : "2-min check-in",
      done: todaySig.reflected,
      href: "/buddy#journal",
    },
  ];

  const last14: RhythmDay[] = Array.from({ length: 14 }, (_, i) => {
    const day = addDays(today, i - 13);
    const sig = daySignals(day);
    return { day, score: sig.score, active: sig.active };
  });

  // Streak counts consecutive active days ending at today, preserving yesterday's streak
  // in the morning before today has any logged activity.
  let streak = 0;
  let offset = todaySig.active ? 0 : 1;
  while (offset < 3660 && daySignals(addDays(today, -offset)).active) {
    streak++;
    offset++;
  }

  // Overdue open tasks from earlier days (strictly t.day < today) not yet on today's live plan blocks.
  const plannedTaskIds = new Set(
    todaySig.blocks
      .filter((b) => b.taskId)
      .map((b) => b.taskId!),
  );
  const { overdue } = todosFor(today, todos);
  const carryOver: CarryOverTask[] = overdue
    .filter((t) => !t.done && t.day < today && !plannedTaskIds.has(t.id))
    .sort((a, b) => b.priority - a.priority || b.day.localeCompare(a.day))
    .slice(0, 4)
    .map((t) => ({
      id: t.id,
      title: t.title,
      day: t.day,
      estimateMin: t.estimateMin,
      priority: t.priority,
      goalId: t.goalId,
      stepLine: formatGoalStepLine(t.title, t.estimateMin),
    }));

  return {
    day: today,
    pillars,
    completedPillars: pillars.filter((p) => p.done).length,
    streak,
    last14,
    carryOver,
  };
}
