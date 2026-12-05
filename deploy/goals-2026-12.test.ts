import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, goals: a goal keeps its plan when renamed, the per-goal page adds up the record
// right, daily orders leave long-term goals to the monthly check-in, and the Sunday review lands in
// the vault with the week's real numbers.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "goals-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "vault");
process.env.DASHBOARD_TZ = "UTC";
test.after(() => fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const today = new Date().toISOString().slice(0, 10);

test("goals: a renamed goal keeps its id, and a new goal with the old title doesn't take it", async () => {
  const { readGoals, writeGoals } = await import("../lib/goals");
  writeGoals([{ id: "", horizon: "now", title: "Ship the funnel", next: "", why: "", done: false }]);
  const [first] = readGoals();
  assert.equal(first.id, "goal-ship-the-funnel");
  writeGoals([{ ...first, title: "Ship the subscriber funnel" }]);
  assert.equal(readGoals()[0].id, "goal-ship-the-funnel", "rename keeps the id");
  writeGoals([...readGoals(), { id: "", horizon: "short", title: "Ship the funnel", next: "", why: "", done: false }]);
  const after = readGoals();
  assert.equal(after.find((g) => g.title === "Ship the subscriber funnel")?.id, "goal-ship-the-funnel");
  assert.equal(after.find((g) => g.title === "Ship the funnel")?.id, "goal-ship-the-funnel-2", "the new one gets a suffix");
  // An id that isn't ours (hand-typed junk) is ignored, not trusted.
  writeGoals([{ id: "../../etc", horizon: "now", title: "Gym", next: "", why: "", done: false }]);
  assert.equal(readGoals()[0].id, "goal-gym");
});

test("goals: a line typed in Obsidian without an id gets the id its title always gave", async () => {
  const { readGoals } = await import("../lib/goals");
  fs.writeFileSync(path.join(process.env.DATA_DIR!, "goals.md"), "# Goals\n\n- [ ] now Learn Rust | weekly: 3h\n");
  const [g] = readGoals();
  assert.equal(g.id, "goal-learn-rust");
  assert.equal(g.weeklyMin, 180);
});

test("mentor: long-term goals get orders only on the 1st; free time merges overlapping events", async () => {
  const { freeMinutes, plansForDay } = await import("../lib/mentor");
  const goals = [
    { id: "goal-a", horizon: "now" as const },
    { id: "goal-b", horizon: "long" as const },
  ];
  const plans = [{ goalId: "goal-a" }, { goalId: "goal-b" }];
  assert.deepEqual(plansForDay(plans, goals, "2026-12-05").map((p) => p.goalId), ["goal-a"]);
  assert.deepEqual(plansForDay(plans, goals, "2027-01-01").map((p) => p.goalId), ["goal-a", "goal-b"]);
  // Only a long-term goal is planned: it keeps its daily orders rather than going silent.
  assert.deepEqual(plansForDay([{ goalId: "goal-b" }], goals, "2026-12-05").map((p) => p.goalId), ["goal-b"]);
  // 08:00–22:00 is 840 min. Events 09–11 and 10–12 overlap (3h), one at 06–07 is outside, 21–23 counts 1h.
  assert.equal(freeMinutes([[540, 660], [600, 720], [360, 420], [1260, 1380]]), 840 - 180 - 60);
  assert.equal(freeMinutes([]), 840);
});

test("goal page: finished tasks count in this week's focus, orders show done / not done, outcome is in order", async () => {
  const { writeGoals } = await import("../lib/goals");
  const { addTodo, updateTodo } = await import("../lib/todos");
  const { logMetric, savePlan } = await import("../lib/mentor");
  const { goalDetail } = await import("../lib/goal-detail");
  writeGoals([{ id: "goal-funnel", horizon: "now", title: "Funnel", next: "Write copy", why: "first revenue", weeklyMin: 300, done: false }]);
  const a = addTodo({ title: "Draft landing", day: today, goalId: "goal-funnel", estimateMin: 30 });
  const b = addTodo({ title: "Record demo", day: today, goalId: "goal-funnel", estimateMin: 60 });
  const c = addTodo({ title: "Email list", day: today, goalId: "goal-funnel", estimateMin: 90 });
  for (const t of [a, b, c]) updateTodo(t.id, { done: true });
  const open = addTodo({ title: "Pricing page", day: today, goalId: "goal-funnel", estimateMin: 45 });
  const dodged = addTodo({ title: "Send 20 DMs", day: today, goalId: "goal-funnel", estimateMin: 40, source: "mentor" });
  fs.mkdirSync(path.join(process.env.DATA_DIR!, "mentor", "days"), { recursive: true });
  fs.writeFileSync(
    path.join(process.env.DATA_DIR!, "mentor", "days", `${today}.json`),
    JSON.stringify({ day: today, note: "", model: "test", createdAt: new Date().toISOString(), orders: [
      { goalId: "goal-funnel", title: "Draft landing", how: "", minutes: 30, todoId: a.id },
      { goalId: "goal-funnel", title: "Send 20 DMs", how: "", minutes: 40, todoId: dodged.id },
      { goalId: "goal-other", title: "Not this goal", how: "", minutes: 30 },
    ] }),
  );
  savePlan({ goalId: "goal-funnel", goalTitle: "Funnel", outcome: { label: "Subscribers", unit: "subs", target: 100, by: "2027-03-01", baseline: 0 }, milestones: [], indicators: [], strategy: "", assumes: [], lockedAt: new Date().toISOString(), createdAt: new Date().toISOString(), model: "test" } as never);
  logMetric("goal-funnel", "outcome", 12, today);
  logMetric("goal-funnel", "outcome", 5, "2026-11-01");

  const d = goalDetail("goal-funnel", today)!;
  assert.equal(d.weeks.length, 8);
  assert.equal(d.weeks.at(-1)!.focusMin, 180, "30 + 60 + 90 from finished tasks");
  assert.deepEqual(d.orders.map((o) => [o.title, o.done]), [["Draft landing", true], ["Send 20 DMs", false]]);
  assert.deepEqual(d.outcome.map((o) => o.value), [5, 12], "by day: the back-filled November value comes first");
  assert.deepEqual(d.open.map((t) => t.id).sort(), [open.id, dodged.id].sort());
  assert.equal(goalDetail("goal-nope", today), null);

  const { goalProgress } = await import("../lib/coach");
  const p = goalProgress().find((x) => x.goal.id === "goal-funnel")!;
  assert.equal(p.taskMin, 60, "median of 30 / 60 / 90");
  assert.equal(p.sessionMin, 50, "no done blocks yet: the default");
});

test("Sunday review: written to data and the vault with the week's numbers", async () => {
  const { writeWeeklyReview, hasWeeklyReview, reviewName } = await import("../lib/goal-review");
  const { weekOf } = await import("../lib/mentor");
  const sunday = weekOf(today)[6];
  assert.equal(hasWeeklyReview(sunday), false);
  const r = writeWeeklyReview(sunday);
  assert.equal(r.vault, true);
  assert.equal(hasWeeklyReview(sunday), true);
  const file = path.join(process.env.MEMORY_VAULT_DIR!, "100 - Me", "Reviews", reviewName(sunday));
  const md = fs.readFileSync(file, "utf8");
  assert.match(md, /## Funnel/);
  assert.match(md, /Focus: 3h of 5h \(60%\)/);
  assert.match(md, /Subscribers: 12 subs/);
  assert.match(md, /Mentor's orders: 1 of 2 done\. Not done: Send 20 DMs\./);
});

test("memory: what he studied is recalled from its key points and concepts", async () => {
  const { createItem, saveItem } = await import("../lib/library");
  const it = createItem({ kind: "text", title: "Pricing lecture", text: "slides", status: "ready" });
  saveItem({ ...it, learning: { state: "ready", thesis: "Price on value.", concepts: [{ term: "Anchoring", explanation: "the first number sets the frame for every later one" }], keyPoints: ["Show the expensive tier first"], questions: [] } });
  const { invalidateMemory, recallMemory } = await import("../lib/memory");
  invalidateMemory();
  const hits = await recallMemory("anchoring expensive tier", 3);
  assert.equal(hits[0]?.kind, "learning");
  assert.match(hits[0].title, /Learned: Pricing lecture/);
});
