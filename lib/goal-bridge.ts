import { dayString } from "./calendar";
import { coachTz, goalProgress } from "./coach";
import { readGoals, type Goal, type GoalHorizon } from "./goals";
import { readLog, readMentorDay, readPlanFor, scorecard } from "./mentor";
import { activeBlocks, readPlan } from "./plan-store";
import { listTodos } from "./todos";
import { readVisionSafe, visionSummaryForContext, type Vision } from "./vision";

export { visionSummaryForContext };

export type GoalNextAction = {
  title: string;
  minutes: number;
  source: "mentor" | "task" | "goal" | "milestone";
  how?: string;
  todoId?: string;
};

export type GoalStep = {
  goalId: string;
  title: string;
  horizon: GoalHorizon;
  why: string;
  due?: string;
  weekMin: number;
  targetMin: number;
  todayMin: number;
  gapMin: number;
  streak: number;
  pace: "hit" | "on-track" | "behind";
  onTodayPlan: boolean;
  nextAction: GoalNextAction | null;
  stepLine: string;
  milestone?: { label: string; by: string };
  vision?: { id: string; title: string; checkedToday: boolean };
  hasLockedPlan: boolean;
};

const GENERIC_WORDS = new Set(
  "a an the to of for and or in on at by with my me i it is be do get go make build work finish complete start study review read write send check call plan push fix update run create task tasks item items thing things stuff project today tomorrow daily weekly morning afternoon evening night hour hours min mins minute minutes new first next time week month year from this that need want more some back down into about good best real step goal goals vision sot neser dhe me te per ne nga prej puno perfundo kryej lexo shkruaj".split(" "),
);

function tokens(text = ""): string[] {
  if (typeof text !== "string" || !text) return [];
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w));
}

function tokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  // Require both tokens to be >= 5 chars with a 5-char prefix and bounded inflection length,
  // avoiding false positives like "land" vs "landing" or "card" vs "cardio".
  if (a.length >= 5 && b.length >= 5 && Math.abs(a.length - b.length) <= 3) {
    if (a.slice(0, 5) === b.slice(0, 5)) return true;
  }
  return false;
}

/**
 * Deterministically links a spoken/typed daily item to the single best open goal
 * using meaningful keyword overlap with the goal's title, next action, why, and
 * any Vision Board cards linked to that goal. Returns undefined on unrelated items
 * or ambiguous ties so errands never falsely attach to a goal.
 */
export function matchGoalForItem(title: string, goals: Goal[], visions: Vision[] = []): string | undefined {
  const itemWords = [...new Set(tokens(title))];
  if (!itemWords.length) return undefined;
  const open = goals.filter((g) => !g.done);
  if (!open.length) return undefined;

  const scores: { id: string; score: number; matches: number; maxMatchedTitleLen: number }[] = [];
  for (const g of open) {
    const linkedVisions = visions.filter((v) => v.goalId === g.id);
    const titleWords = [...new Set(tokens(g.title))];
    const extraWords = [
      ...new Set([
        ...tokens(g.next),
        ...tokens(g.why),
        ...linkedVisions.flatMap((v) => [...tokens(v.title), ...tokens(v.why)]),
      ]),
    ];
    let score = 0;
    let matches = 0;
    let maxMatchedTitleLen = 0;
    for (const w of itemWords) {
      if (titleWords.some((tw) => tokenMatches(w, tw))) {
        score += 3;
        matches++;
        if (w.length > maxMatchedTitleLen) maxMatchedTitleLen = w.length;
      } else if (extraWords.some((ew) => tokenMatches(w, ew))) {
        score += 2;
        matches++;
      }
    }
    if (matches > 0) scores.push({ id: g.id, score, matches, maxMatchedTitleLen });
  }
  if (!scores.length) return undefined;
  scores.sort((a, b) => b.score - a.score || b.matches - a.matches);
  const top = scores[0];
  const second = scores[1];
  // Require either >= 2 matching specific tokens, or a strong unique title token (>= 4 chars) itself.
  const strongSingle = top.matches === 1 && top.score >= 3 && top.maxMatchedTitleLen >= 4;
  if (top.matches < 2 && !strongSingle) return undefined;
  if (second && top.score - second.score < 2) return undefined;
  return top.id;
}

const ACTION_VERB_START = /^(?:study|review|prepare|finish|complete|write|read|draft|practice|solve|work|clean|organize|debug|code|test|deploy|ship|build|refactor|fix|update|create|design|polish|implement|push|commit|submit|send|email|reply|message|call|book|buy|pay|pack|cook|record|edit|film|publish|outline|research|install|configure|check|sync|setup|set up|puno|m[ëe]so|shkruaj|lexo|p[ëe]rfundo|kryej|p[ëe]rgatit|rregullo|d[ëe]rgo|dor[ëe]z[ou]|pastro)\b/i;

/**
 * Formats a goal's concrete next move as an imperative transcript line that
 * the deterministic daily planner parser accepts cleanly offline or online.
 */
export function formatGoalStepLine(title: string, minutes = 45): string {
  const clean = title.trim().replace(/\s+/g, " ");
  const phrase = ACTION_VERB_START.test(clean) ? clean : `Work on ${clean}`;
  return `${phrase} for ${Math.max(15, Math.round(minutes))} min`;
}

const weekShare = (today: string) => (((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 0.5) / 7;
const HORIZON_RANK: Record<GoalHorizon, number> = { now: 0, short: 1, long: 2 };

/**
 * Returns the active goals and the single concrete next action needed today to move
 * each one forward, unifying Mentor orders, goal-linked open tasks, Goal.next,
 * locked milestones, and Vision Board cards.
 */
export function todayGoalSteps(today: string): GoalStep[] {
  const anchor = today === dayString(coachTz()) ? new Date() : new Date(`${today}T12:00:00Z`);
  const progress = goalProgress(anchor);
  const visions = readVisionSafe();
  const todos = listTodos();
  const todoById = new Map(todos.map((t) => [t.id, t]));
  const planBlocks = activeBlocks(readPlan(today));
  const plannedGoalIds = new Set<string>();
  const plannedTaskIds = new Set<string>();
  for (const b of planBlocks) {
    if (b.status === "dropped" || b.status === "moved") continue;
    const gid = b.goalId ?? (b.taskId ? todoById.get(b.taskId)?.goalId : undefined);
    if (gid) plannedGoalIds.add(gid);
    if (b.taskId) plannedTaskIds.add(b.taskId);
  }
  const mentorDay = readMentorDay(today);
  const log = readLog();
  const share = weekShare(today);

  const steps: GoalStep[] = [];
  for (const p of progress) {
    if (p.goal.done) continue;
    const plan = readPlanFor(p.goal.id);
    const linkedVision = visions.find((v) => v.goalId === p.goal.id);
    // Surface now/short goals always, plus long goals that have a locked Mentor plan or linked Vision card.
    if (p.goal.horizon === "long" && !plan?.lockedAt && !linkedVision) continue;

    const card = plan?.lockedAt ? scorecard(plan, today, log) : null;
    const openOrder = mentorDay?.orders.find(
      (o) => o.goalId === p.goal.id && (!o.todoId || !todoById.get(o.todoId)?.done),
    );
    const goalTasks = todos
      .filter((t) => !t.done && t.goalId === p.goal.id && t.day <= today)
      .sort((a, b) => b.priority - a.priority || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.day.localeCompare(b.day));
    const openUnplannedTask = goalTasks.find((t) => !plannedTaskIds.has(t.id));
    const openAnyTask = openUnplannedTask ?? goalTasks[0];

    let nextAction: GoalNextAction | null = null;
    if (openOrder) {
      nextAction = {
        title: openOrder.title,
        minutes: openOrder.minutes,
        source: "mentor",
        how: openOrder.how || undefined,
        todoId: openOrder.todoId,
      };
    } else if (openAnyTask) {
      nextAction = {
        title: openAnyTask.title,
        minutes: openAnyTask.estimateMin,
        source: "task",
        todoId: openAnyTask.id,
      };
    } else if (p.goal.next.trim()) {
      nextAction = {
        title: p.goal.next.trim(),
        minutes: p.sessionMin,
        source: "goal",
      };
    } else if (card?.nextMilestone) {
      nextAction = {
        title: card.nextMilestone.label,
        minutes: p.sessionMin,
        source: "milestone",
      };
    }

    const gapMin = Math.round(p.targetMin * share) - p.weekMin;
    const pace: GoalStep["pace"] =
      p.weekMin >= p.targetMin ? "hit" : gapMin > 30 ? "behind" : "on-track";

    steps.push({
      goalId: p.goal.id,
      title: p.goal.title,
      horizon: p.goal.horizon,
      why: p.goal.why,
      due: p.goal.due,
      weekMin: p.weekMin,
      targetMin: p.targetMin,
      todayMin: p.todayDoneMin,
      gapMin,
      streak: p.streak,
      pace,
      onTodayPlan: plannedGoalIds.has(p.goal.id),
      nextAction,
      stepLine: formatGoalStepLine(nextAction?.title ?? p.goal.title, nextAction?.minutes ?? p.sessionMin),
      ...(card?.nextMilestone ? { milestone: { label: card.nextMilestone.label, by: card.nextMilestone.by } } : {}),
      ...(linkedVision
        ? { vision: { id: linkedVision.id, title: linkedVision.title, checkedToday: linkedVision.completed.includes(today) } }
        : {}),
      hasLockedPlan: !!plan?.lockedAt,
    });
  }

  return steps.sort((a, b) => {
    // Unscheduled goals with a Mentor order or behind pace lead so Today surfaces what actually needs action.
    const aNeeds = !a.onTodayPlan && a.pace !== "hit" ? 0 : 1;
    const bNeeds = !b.onTodayPlan && b.pace !== "hit" ? 0 : 1;
    if (aNeeds !== bNeeds) return aNeeds - bNeeds;
    const aMentor = a.nextAction?.source === "mentor" ? 0 : 1;
    const bMentor = b.nextAction?.source === "mentor" ? 0 : 1;
    if (aMentor !== bMentor) return aMentor - bMentor;
    const aBehind = a.pace === "behind" ? 0 : 1;
    const bBehind = b.pace === "behind" ? 0 : 1;
    if (aBehind !== bBehind) return aBehind - bBehind;
    return HORIZON_RANK[a.horizon] - HORIZON_RANK[b.horizon] || b.gapMin - a.gapMin;
  });
}

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/**
 * Compact active-goal guidance block for Buddy/Assistant, covering active goals
 * even before a formal Mentor plan is locked.
 */
export function activeGoalStepsText(today: string): { text: string; count: number } {
  const steps = todayGoalSteps(today);
  if (!steps.length) return { text: "", count: 0 };
  const lines = steps.map((s) => {
    const parts = [
      `- [${s.goalId}] ${s.title} (${s.horizon}${s.due ? `, due ${s.due}` : ""})`,
      `this week: ${fmtMin(s.weekMin)}/${fmtMin(s.targetMin)} (${s.pace}${s.pace === "behind" ? `, ${fmtMin(s.gapMin)} behind` : ""})`,
      s.onTodayPlan ? "on today's plan" : "NOT on today's plan yet",
      s.nextAction ? `next move (${s.nextAction.source}): ${s.nextAction.title} (~${s.nextAction.minutes}m)` : "no concrete next step set",
      s.milestone ? `next milestone: ${s.milestone.label} by ${s.milestone.by}` : "",
      s.vision ? `vision: ${s.vision.title} (${s.vision.checkedToday ? "checked in" : "unchecked"})` : "",
      s.why ? `why: ${s.why}` : "",
    ].filter(Boolean);
    return parts.join(" | ");
  });
  return { text: lines.join("\n"), count: steps.length };
}

export function openGoalsList(): { id: string; title: string; horizon: GoalHorizon }[] {
  return readGoals()
    .filter((g) => !g.done)
    .map((g) => ({ id: g.id, title: g.title, horizon: g.horizon }));
}
