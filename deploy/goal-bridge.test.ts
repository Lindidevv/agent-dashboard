import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-bridge-"));
process.env.DATA_DIR = dir;
process.env.MEMORY_VAULT_DIR = path.join(dir, "no-vault");
process.env.DASHBOARD_TZ = "UTC";

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("matchGoalForItem matches open goals via title, next action, or linked vision without false positives", async () => {
  const { matchGoalForItem, formatGoalStepLine } = await import("../lib/goal-bridge");
  const { localDayItem } = await import("../lib/day-intake");
  const goals = [
    { id: "goal-383", horizon: "now" as const, title: "Ship 383 subscriber funnel", next: "Write landing copy", why: "First revenue", done: false },
    { id: "goal-algo", horizon: "short" as const, title: "Ace algorithms exam", next: "Solve dynamic programming problems", why: "CS degree", done: false },
    { id: "goal-web", horizon: "short" as const, title: "Launch new website", next: "Finish hero", why: "", done: false },
    { id: "goal-land", horizon: "short" as const, title: "Land AI engineer role", next: "Practice ML system design", why: "Career", done: false },
    { id: "goal-done", horizon: "now" as const, title: "Old finished website", next: "Deploy website", why: "", done: true },
  ];
  const visions = [
    { id: "v1", title: "Kosovo newsroom empire", why: "Independent media", color: "peach" as const, goalId: "goal-383", completed: [] },
  ];

  assert.equal(matchGoalForItem("Write landing copy for 383 funnel", goals, visions), "goal-383");
  assert.equal(matchGoalForItem("Practice dynamic programming for algorithms", goals, visions), "goal-algo");
  assert.equal(matchGoalForItem("Review Kosovo newsroom layout", goals, visions), "goal-383");
  assert.equal(matchGoalForItem("Buy milk and groceries", goals, visions), undefined, "unrelated errands stay unlinked");
  assert.equal(matchGoalForItem("Finish work today", goals, visions), undefined, "generic filler words do not match");
  assert.equal(matchGoalForItem("Buy new shoes", goals, visions), undefined, "generic word 'new' must not match 'Launch new website'");
  assert.equal(matchGoalForItem("Fix landing layout", goals, visions), undefined, "4-char 'land' must not prefix-match 'landing'");

  // formatGoalStepLine always yields a line accepted deterministically by localDayItem
  const nounStep = formatGoalStepLine("Pricing page milestone", 45);
  assert.equal(nounStep, "Work on Pricing page milestone for 45 min");
  assert.equal(localDayItem(nounStep)?.minutes, 45);
  const verbStep = formatGoalStepLine("Write landing copy", 60);
  assert.equal(verbStep, "Write landing copy for 60 min");
  assert.equal(localDayItem(verbStep)?.minutes, 60);
});

test("todayGoalSteps ranks concrete next moves (mentor order > open task > goal.next) with vision and plan status", async () => {
  const { writeGoals } = await import("../lib/goals");
  const { writeVision } = await import("../lib/vision");
  const { addTodo } = await import("../lib/todos");
  const { savePlan } = await import("../lib/plan-store");
  const { savePlan: saveMentorPlan } = await import("../lib/mentor");
  const { todayGoalSteps, visionSummaryForContext, activeGoalStepsText, openGoalsList } = await import("../lib/goal-bridge");

  const today = "2026-12-23";
  writeGoals([
    { id: "goal-383", horizon: "now", title: "Ship 383 funnel", next: "Draft hero copy", why: "First revenue", weeklyMin: 300, done: false },
    { id: "goal-algo", horizon: "short", title: "Master algorithms", next: "Read graph chapter", why: "Interview prep", weeklyMin: 180, done: false },
  ]);
  writeVision([
    { id: "v-383", title: "383 self-sustaining newsroom", why: "Real revenue", color: "mint", goalId: "goal-383", reminder: "09:00", completed: [today] },
    { id: "v-health", title: "Run 10K", why: "Energy", color: "peach", completed: [] },
  ]);
  saveMentorPlan({
    goalId: "goal-383",
    goalTitle: "Ship 383 funnel",
    outcome: { label: "Subscribers", unit: "subs", target: 100, by: "2027-06-01", baseline: 10 },
    milestones: [{ by: "2027-02-01", label: "Launch pricing page", value: 25 }],
    indicators: [{ key: "outreach", label: "Outreach sent", unit: "DMs", weekly: 20 }],
    strategy: "Ship first.",
    assumes: [],
    lockedAt: new Date().toISOString(),
    model: "test",
    createdAt: new Date().toISOString(),
  });
  // Write a mentor order for today on goal-383
  const mentorDayFile = path.join(dir, "mentor", "days", `${today}.json`);
  fs.mkdirSync(path.dirname(mentorDayFile), { recursive: true });
  const orderTodo = addTodo({ title: "Send 10 launch DMs for 383", day: today, goalId: "goal-383", estimateMin: 45, priority: 3, source: "mentor" });
  fs.writeFileSync(mentorDayFile, JSON.stringify({
    day: today,
    note: "Ship outreach.",
    orders: [{ goalId: "goal-383", title: "Send 10 launch DMs for 383", how: "Message warm leads with link", minutes: 45, todoId: orderTodo.id }],
    model: "test",
    createdAt: new Date().toISOString(),
  }));

  // Add a planned block for goal-algo so onTodayPlan is true for it
  savePlan(today, [{ blockId: "blk-algo-1", start: "10:00", end: "11:00", title: "Master algorithms", kind: "focus", goalId: "goal-algo" }]);

  const steps = todayGoalSteps(today);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].goalId, "goal-383", "unscheduled goal with mentor order ranks first");
  assert.equal(steps[0].nextAction?.source, "mentor");
  assert.equal(steps[0].nextAction?.title, "Send 10 launch DMs for 383");
  assert.equal(steps[0].nextAction?.minutes, 45);
  assert.equal(steps[0].vision?.title, "383 self-sustaining newsroom");
  assert.equal(steps[0].vision?.checkedToday, true);
  assert.equal(steps[0].onTodayPlan, false);
  assert.equal(steps[0].milestone?.label, "Launch pricing page");

  const algo = steps.find((s) => s.goalId === "goal-algo")!;
  assert.equal(algo.nextAction?.source, "goal");
  assert.equal(algo.nextAction?.title, "Read graph chapter");
  assert.equal(algo.onTodayPlan, true);

  const summary = visionSummaryForContext(today);
  assert.equal(summary.total, 2);
  assert.equal(summary.checked, 1);
  assert.match(summary.text, /383 self-sustaining newsroom.*checked in today/i);
  assert.match(summary.text, /linked goal: Ship 383 funnel/i);
  assert.match(summary.text, /Run 10K.*not checked in yet/i);

  const activeText = activeGoalStepsText(today);
  assert.equal(activeText.count, 2);
  assert.match(activeText.text, /Send 10 launch DMs for 383/);
  assert.equal(openGoalsList().length, 2);
});
