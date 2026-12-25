import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daily-ritual-"));
process.env.DATA_DIR = dir;
process.env.MEMORY_VAULT_DIR = path.join(dir, "no-vault");
process.env.DASHBOARD_TZ = "UTC";
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("dailyRitual aggregates 4 consistency pillars, active streak, 14-day rhythm, and overdue carry-over tasks", async () => {
  const { writeVision } = await import("../lib/vision");
  const { savePlan, setBlockStatus } = await import("../lib/plan-store");
  const { addEntry } = await import("../lib/journal");
  const { addTodo } = await import("../lib/todos");
  const { dailyRitual } = await import("../lib/daily-ritual");

  const today = "2026-12-25";
  const yesterday = "2026-12-24";
  const twoDaysAgo = "2026-12-23";

  // Seed 2 previous active days + today partially complete
  writeVision([
    { id: "v1", title: "Become AI Engineer", why: "Career", color: "mint", pinned: true, completed: [twoDaysAgo, yesterday, today] },
    { id: "v2", title: "Ship 383", why: "Revenue", color: "peach", completed: [yesterday] },
  ]);

  savePlan(yesterday, [{ blockId: "b-y1", start: "09:00", end: "10:00", title: "Study ML", kind: "focus" }]);
  setBlockStatus(yesterday, "b-y1", "done");

  savePlan(today, [
    { blockId: "b-t1", start: "09:00", end: "10:00", title: "Build evals", kind: "focus" },
    { blockId: "b-t2", start: "11:00", end: "12:00", title: "Review PRs", kind: "task" },
  ]);
  setBlockStatus(today, "b-t1", "done");

  addEntry(yesterday, "Good progress yesterday.", "text", 4);

  // Add 2 overdue tasks (one already planned on today, one not planned yet) + 1 today task
  const plannedOverdue = addTodo({ title: "Finish database lab", day: yesterday, estimateMin: 45, priority: 3 });
  const unplannedOverdue = addTodo({ title: "Email advisor about thesis", day: yesterday, estimateMin: 20, priority: 2 });
  addTodo({ title: "Today normal task", day: today, estimateMin: 30, priority: 1 });
  // Attach plannedOverdue to a block on today so it's NOT suggested as unplanned carry-over
  savePlan(today, [
    { blockId: "b-t1", start: "09:00", end: "10:00", title: "Build evals", kind: "focus" },
    { blockId: "b-t2", start: "11:00", end: "12:00", title: "Finish database lab", kind: "task", taskId: plannedOverdue.id },
  ]);
  setBlockStatus(today, "b-t1", "done");

  const r = dailyRitual(today);
  assert.equal(r.day, today);
  assert.equal(r.streak, 3, "twoDaysAgo (vision) + yesterday (all) + today (vision+plan+focus) = 3-day streak");
  assert.equal(r.last14.length, 14);
  assert.equal(r.last14[13].day, today);
  assert.equal(r.last14[12].score, 4, "yesterday hit all 2/2 visions + plan + focus + reflect");
  assert.equal(r.last14[13].score, 2, "today hit plan + focus (vision is 1/2 partial, reflect not logged)");
  assert.equal(r.completedPillars, 2, "completedPillars matches today's score exactly");

  const byKey = Object.fromEntries(r.pillars.map((p) => [p.key, p]));
  assert.equal(byKey.vision.done, false, "1 of 2 visions checked is partial, not fully done");
  assert.equal(byKey.vision.partial, true);
  assert.equal(byKey.plan.done, true);
  assert.equal(byKey.focus.done, true);
  assert.equal(byKey.reflect.done, false);

  assert.equal(r.carryOver.length, 1);
  assert.equal(r.carryOver[0].id, unplannedOverdue.id);
  assert.equal(r.carryOver[0].title, "Email advisor about thesis");

  // Regression: carrying over an overdue task via ensureDayTodos adopts and promotes it without creating a duplicate
  const { ensureDayTodos, listTodos } = await import("../lib/todos");
  const { dayItemKey } = await import("../lib/day-intake");
  const beforeCount = listTodos().length;
  const adopted = ensureDayTodos(
    today,
    [{ key: dayItemKey("Work on Email advisor about thesis"), title: "Work on Email advisor about thesis", minutes: 20, quote: "Email advisor about thesis" }],
    dayItemKey,
  );
  assert.equal(adopted.added, 0, "adopting overdue task must not create a duplicate todo");
  assert.equal(adopted.tasks[0].id, unplannedOverdue.id);
  assert.equal(adopted.tasks[0].day, today, "adopted overdue task is promoted to today");
  assert.equal(listTodos().length, beforeCount);
  assert.equal(dailyRitual(today).carryOver.length, 0, "adopted task clears from carry-over list");
});

test("undoing a completed task-linked block reopens both the block and the linked task", async () => {
  const { runAs, userTenant } = await import("../lib/tenant");
  const { addTodo, listTodos } = await import("../lib/todos");
  const { activeBlocks, readPlan, savePlan, setBlockStatus } = await import("../lib/plan-store");
  const { POST } = await import("../app/api/plan/blocks/route");

  const undoUser = userTenant({ id: "undo-user", name: "Undo", tz: "UTC" });
  const day = "2026-12-25";
  await runAs(undoUser, async () => {
    const task = addTodo({ title: "Ship vision board", day, estimateMin: 45, priority: 2 });
    savePlan(day, [{ blockId: "blk-undo", start: "10:00", end: "10:45", title: "Ship vision board", kind: "task", taskId: task.id }]);
    setBlockStatus(day, "blk-undo", "start");

    const doneRes = await POST(new Request("http://localhost/api/plan/blocks", {
      method: "POST",
      body: JSON.stringify({ day, id: "blk-undo", action: "done", completeTask: true }),
    }));
    assert.equal(doneRes.status, 200);
    assert.equal(listTodos().find((t) => t.id === task.id)?.done, true);

    const undoRes = await POST(new Request("http://localhost/api/plan/blocks", {
      method: "POST",
      body: JSON.stringify({ day, id: "blk-undo", action: "planned", reopenTask: true }),
    }));
    assert.equal(undoRes.status, 200);
    assert.equal(listTodos().find((t) => t.id === task.id)?.done, false, "linked task reopened");
    const visible = activeBlocks(readPlan(day));
    assert.equal(visible.length, 1, "undone block remains visible in activeBlocks instead of vanishing");
    assert.equal(visible[0].status, "planned");
  });
});

test("dailyRitual preserves yesterday's streak in the morning before anything is logged today", async () => {
  const { runAs, userTenant } = await import("../lib/tenant");
  const { writeVision } = await import("../lib/vision");
  const { dailyRitual } = await import("../lib/daily-ritual");

  const fresh = userTenant({ id: "morning-user", name: "Morning", tz: "UTC" });
  await runAs(fresh, async () => {
    writeVision([{ id: "vm", title: "Daily focus", why: "", color: "sky", completed: ["2026-12-23", "2026-12-24"] }]);
    const r = dailyRitual("2026-12-25");
    assert.equal(r.streak, 2, "morning with 0 today still carries yesterday's 2-day streak");
    assert.equal(r.completedPillars, 0);
  });
});
