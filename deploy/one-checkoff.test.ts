import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "one-checkoff-"));
process.env.DASHBOARD_TZ = "UTC";
const { addTodo } = await import("../lib/todos");
const { finishTodo } = await import("../lib/todo-actions");
const { coachNow } = await import("../lib/coach");
const { addBlock, activeBlocks, readPlan } = await import("../lib/plan-store");
const { board } = await import("../lib/day-board");
const { tally } = await import("../lib/day-tally");
const { addDays } = await import("../lib/calendar");
after(() => fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

test("checking off a task once clears unused agenda reservations and keeps the session record truthful", async () => {
  const day = coachNow().day;
  const task = addTodo({ title: "A completed deliverable", day });
  const b = addBlock(day, { title: task.title, taskId: task.id, start: "15:00", length: 30, kind: "task" });
  await finishTodo(task.id);
  assert.equal(board(day).tasks.find((t) => t.id === task.id)?.done, true);
  assert.equal(activeBlocks(readPlan(day)).some((x) => x.id === b.id), false);
  assert.equal(readPlan(day)?.blocks.find((x) => x.id === b.id)?.startedAt, undefined);
  assert.equal(tally(day).items.filter((x) => x.title === task.title).length, 1);
  await finishTodo(task.id, false);
  assert.equal(activeBlocks(readPlan(day)).some((x) => x.id === b.id), true);
});

test("old unfinished work stays on its original day, unless explicitly scheduled for Today", () => {
  const day = coachNow().day;
  const past = addDays(day, -1);
  const old = addTodo({ title: "Old backlog", day: past });
  const chosen = addTodo({ title: "Explicitly on today", day, due: past });
  assert.equal(board(day).tasks.some((t) => t.id === old.id), false);
  assert.equal(board(day).tasks.some((t) => t.id === chosen.id), true);
  assert.equal(tally(day).items.some((x) => x.title === old.title), false);
  assert.equal(board(past).tasks.some((t) => t.id === old.id), true);
  const dueFromYesterday = addTodo({ title: "Deadline today from yesterday", day: past, due: day });
  const dueFromTomorrow = addTodo({ title: "Deadline today despite planned date", day: addDays(day, 1), due: day });
  assert.equal(board(day).tasks.some((t) => t.id === dueFromYesterday.id), true);
  assert.equal(board(day).tasks.some((t) => t.id === dueFromTomorrow.id), true);
});

test("Today calendar completes the task without claiming that an unstarted session happened", async () => {
  const { POST } = await import("../app/api/plan/blocks/route");
  const day = coachNow().day;
  const task = addTodo({ title: "Finish from the calendar", day });
  const b = addBlock(day, { title: task.title, taskId: task.id, start: "16:00", length: 30, kind: "task" });
  const result = await POST(new Request("http://localhost/api/plan/blocks", {
    method: "POST", body: JSON.stringify({ day, id: b.id, action: "done", completeTask: true }),
  }));
  assert.equal(result.status, 200);
  assert.equal(board(day).tasks.find((t) => t.id === task.id)?.done, true);
  assert.equal(readPlan(day)?.blocks.find((x) => x.id === b.id)?.startedAt, undefined);
  assert.equal(activeBlocks(readPlan(day)).some((x) => x.id === b.id), false);
});

test("scheduling a backlog task opts it back into Today without changing its deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T08:00:00Z") });
  const { scheduleTodo } = await import("../lib/todo-actions");
  const day = coachNow().day;
  const prior = addDays(day, -1);
  const task = addTodo({ title: "Chosen from backlog", day: prior, due: prior });
  const result = await scheduleTodo(task.id, { start: "13:00", length: 30 });
  assert.ok(result.block, result.error);
  const scheduled = board(day).tasks.find((t) => t.id === task.id);
  assert.equal(scheduled?.day, day);
  assert.equal(scheduled?.due, prior);
});

test("checking off a running task records the time actually worked", async () => {
  const day = coachNow().day;
  const task = addTodo({ title: "Finish an active work session", day });
  const b = addBlock(day, { title: task.title, taskId: task.id, start: "15:00", length: 30, kind: "task", status: "running" });
  await finishTodo(task.id);
  const session = activeBlocks(readPlan(day)).find((x) => x.id === b.id);
  assert.equal(session?.status, "done");
  assert.ok(session?.startedAt);
  assert.ok(session?.doneAt);
});
