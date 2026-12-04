import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

// Day planner v2 (2026-12-04): voice → Sol 6.2 → tasks with time estimates → every task and every
// active goal gets a time block, and what Lind pins himself is never moved or double-booked.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "day-planner-v2-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.PLAN_DAY_START = "08:00";
process.env.PLAN_DAY_END = "13:00";
process.env.GROQ_API_KEY = "test";
process.env.SOL_ENABLED = "0";
delete process.env.SOL_MODEL;
delete process.env.SOL_FALLBACK_MODEL;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (request: string | URL | Request) => {
  const url = new URL(String(request));
  // Every model is "out of quota": the planner must still place everything on its own.
  if (url.hostname === "api.groq.com") return Response.json({}, { status: 429 });
  throw new Error(`Unexpected test request: ${url.hostname}`);
}) as typeof fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
});

const { draftSchedule, goalDailyMin } = await import("../lib/planner-schedule");
const { cleanItems, touchesDay } = await import("../lib/say");
const { solModels, modelMissing } = await import("../lib/sol");
const { addBlock, readPlan, savePlan, activeBlocks } = await import("../lib/plan-store");
const { addTodo, removeTodo } = await import("../lib/todos");
const { fitDay, runMorning } = await import("../lib/autopilot");

const DAY = "2026-12-04";
const setClock = (ctx: TestContext, time = "07:30") => ctx.mock.timers.enable({ apis: ["Date"], now: new Date(`${DAY}T${time}:00Z`) });
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => min(a.start) < min(b.end) && min(a.end) > min(b.start);

test("Sol tries 6.2 first and falls back to 6.1 only when the account can't use the model", () => {
  assert.deepEqual(solModels(), ["gpt-6.2-sol", "gpt-6.1-sol"]);
  process.env.SOL_MODEL = "gpt-7-sol";
  process.env.SOL_FALLBACK_MODEL = "";
  try {
    assert.deepEqual(solModels(), ["gpt-7-sol"]);
  } finally {
    delete process.env.SOL_MODEL;
    delete process.env.SOL_FALLBACK_MODEL;
  }
  assert.equal(modelMissing(`ERROR: {"status":400,"error":{"message":"The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}`), true);
  assert.equal(modelMissing("stream disconnected before completion"), false);
});

test("every spoken task carries a time estimate, and says whether Lind named it", () => {
  const items = cleanItems(
    [
      { kind: "task", title: "Finish the 383 pitch deck", day: DAY, estimateMin: 90, estimateSaid: true },
      { kind: "task", title: "Call the bank about the card", day: DAY },
      { kind: "task", title: "Write the newsletter", day: DAY, estimateMin: 40, estimateSaid: false },
    ],
    DAY,
    new Set(),
  );
  assert.deepEqual(items.map((i) => i.kind === "task" && [i.estimateMin, i.estimateSaid]), [[90, true], [30, false], [40, false]]);
});

test("a voice save that changes today asks for a re-fit; one for next week doesn't", () => {
  const items = cleanItems([{ kind: "task", title: "Pay the rent", day: DAY }, { kind: "event", title: "Dentist", date: "2026-12-10", start: "10:00" }], DAY, new Set());
  assert.equal(touchesDay(items, DAY), true);
  assert.equal(touchesDay(items.slice(1), DAY), false);
});

test("each active goal without time today gets a focus block, the main goal first", () => {
  const goals = [
    { id: "ship-383", title: "Grow 383 to 50k readers", next: "Write the launch post", weeklyMin: 300 },
    { id: "fit", title: "Get fit", next: "", weeklyMin: undefined },
  ];
  assert.equal(goalDailyMin(goals[0]), 60);
  assert.equal(goalDailyMin(goals[1]), 45);
  const r = draftSchedule(DAY, [{ start: 8 * 60, end: 13 * 60 }], [], [], new Set(goals.map((g) => g.id)), [], goals);
  const focus = r.blocks.filter((b) => b.kind === "focus");
  assert.deepEqual(focus.map((b) => [b.goalId, b.title, b.start, b.end]), [
    ["ship-383", "Write the launch post", "08:00", "09:00"],
    ["fit", "Get fit", "09:15", "10:00"],
  ]);
  // A goal that already has time today isn't booked twice.
  const kept = [{ blockId: "k", start: "11:00", end: "12:00", title: "Launch post", kind: "focus" as const, goalId: "ship-383" }];
  const again = draftSchedule(DAY, [{ start: 8 * 60, end: 13 * 60 }], [], kept, new Set(goals.map((g) => g.id)), [], goals);
  assert.equal(again.blocks.filter((b) => b.goalId === "ship-383").length, 1);
});

test("blocks Lind adds himself are pinned, and a re-plan keeps the pin", () => {
  const b = addBlock("2026-12-05", { start: "18:00", length: 60, title: "Gym" });
  assert.equal(b.pinned, true);
  const plan = readPlan("2026-12-05")!;
  savePlan("2026-12-05", activeBlocks(plan).map((x) => ({ blockId: x.id, start: x.start, end: x.end, title: x.title, kind: x.kind })));
  assert.equal(readPlan("2026-12-05")!.blocks.find((x) => x.id === b.id)?.pinned, true);
});

test("fitting the day keeps pinned blocks, replaces the planner's own future blocks, and books every task", async (ctx) => {
  setClock(ctx);
  const deck = addTodo({ title: "Finish the pitch deck", day: DAY, estimateMin: 60 });
  const bank = addTodo({ title: "Call the bank", day: DAY, estimateMin: 15 });
  savePlan(DAY, [{ blockId: "old", start: "10:00", end: "11:00", title: "Yesterday's guess", kind: "focus" }]);
  const gym = addBlock(DAY, { start: "08:00", length: 60, title: "Gym" });
  try {
    const r = await fitDay("I said gym at 8, then the deck");
    assert.equal(r.error, undefined);
    const blocks = activeBlocks(readPlan(DAY));
    const g = blocks.find((b) => b.id === gym.id);
    assert.ok(g?.pinned, "the pinned gym block stays");
    assert.equal(g?.start, "08:00");
    // The planner's old guess is replaced outright — not left behind as a "dropped" (missed) block.
    assert.equal(readPlan(DAY)!.blocks.some((b) => b.id === "old"), false);
    for (const t of [deck, bank]) assert.ok(blocks.some((b) => b.taskId === t.id), `${t.title} has a block`);
    for (const b of blocks) if (b.id !== gym.id) assert.equal(overlaps(b, g!), false, `${b.title} clashes with the gym`);
  } finally {
    removeTodo(deck.id);
    removeTodo(bank.id);
    savePlan(DAY, []);
  }
});

test("one voice block no longer stops the morning plan: Autopilot plans around it", async (ctx) => {
  setClock(ctx, "07:30");
  const day = "2026-12-04";
  savePlan(day, []);
  const task = addTodo({ title: "Draft the sponsor email", day, estimateMin: 45 });
  const pinned = addBlock(day, { start: "12:00", length: 60, title: "Lunch with Arben" });
  try {
    const log = await runMorning();
    assert.notEqual(log.skipped, "planned");
    const blocks = activeBlocks(readPlan(day));
    assert.ok(blocks.some((b) => b.id === pinned.id && b.start === "12:00"), "his block stays where he put it");
    assert.ok(blocks.some((b) => b.taskId === task.id), "the task got a block");
  } finally {
    removeTodo(task.id);
  }
});
