import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, Buddy v2: it sees the locked plans and today's orders, remembers what he said he'd
// do and follows up once, keeps every model's request under one budget, and says what it drew on.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "no-vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.GROQ_API_KEY = "test";

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
});

const today = new Date().toISOString().slice(0, 10);

test("commitments: added once, kept by id, due ones followed up once", async () => {
  const { applyCommitments, dueCommitments, markFollowedUp, openCommitments } = await import("../lib/commitments");
  const { added } = applyCommitments([{ text: "Send the proposal to Arben", by: today }, { text: "send the proposal to Arben!", by: null }, { text: "ok" }], []);
  assert.equal(added.length, 1, "a repeat and a too-short one are skipped");
  applyCommitments([{ text: "Call the bank", by: "2099-01-01" }], []);
  assert.deepEqual(dueCommitments(today).map((c) => c.text), ["Send the proposal to Arben"]);
  markFollowedUp(added[0].id, today);
  assert.equal(dueCommitments(today).length, 0, "one follow-up only");
  applyCommitments([], [added[0].id, "c-not-mine"]);
  assert.deepEqual(openCommitments(today).map((c) => c.text), ["Call the bank"]);
});

test("buddy: plans, orders and open commitments are in the context; the conversation is trimmed to fit", async () => {
  const { writeGoals } = await import("../lib/goals");
  const { savePlan } = await import("../lib/mentor");
  const { appendThread, buddyContext } = await import("../lib/buddy");
  writeGoals([{ id: "goal-funnel", horizon: "now", title: "Funnel", next: "", why: "", done: false }]);
  savePlan({ goalId: "goal-funnel", goalTitle: "Funnel", outcome: { label: "Subscribers", unit: "subs", target: 100, by: "2099-03-01", baseline: 0 }, milestones: [], indicators: [], strategy: "secret strategy", assumes: [], lockedAt: new Date().toISOString(), createdAt: new Date().toISOString(), model: "test" } as never);
  const long = "x".repeat(800);
  for (let i = 0; i < 16; i++) appendThread({ role: i % 2 ? "buddy" : "lind", text: `${i} ${long}`, at: new Date().toISOString() });
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const { user, sources } = await buddyContext("how am I doing on the funnel?", today);
  globalThis.fetch = realFetch;
  assert.match(user, /Goal goal-funnel: Funnel/);
  assert.match(user, /target 100 by 2099-03-01/);
  assert.doesNotMatch(user, /secret strategy/, "the long strategy stays with the mentor");
  assert.match(user, /\[c-[a-z0-9]+-0\] Call the bank/);
  assert.ok(user.length <= 36_500, `context is ${user.length} chars`);
  assert.match(user, /You \(\d{4}-\d{2}-\d{2}\): 15 x/, "the newest turn is kept");
  assert.ok(sources.includes("your plan for Funnel"));
  assert.ok(sources.includes("what you said you'd do"));
});

test("buddy: a reply records what he says he'll do and shows its sources", async () => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (String(input).includes("api.groq.com"))
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: "Good. Friday it is.", actions: [], commitments: [{ text: "Ship the pricing page", by: "2099-01-02" }], kept: [] }) } }] }));
    throw new Error("offline");
  }) as typeof fetch;
  const { buddyReply } = await import("../lib/buddy");
  const turn = await buddyReply("I'll ship the pricing page by Friday");
  globalThis.fetch = realFetch;
  assert.equal(turn.text, "Good. Friday it is.");
  assert.ok(turn.sources?.includes("your plan for Funnel"));
  const { openCommitments } = await import("../lib/commitments");
  assert.ok(openCommitments(today).some((c) => c.text === "Ship the pricing page" && c.by === "2099-01-02"));
});

test("buddy and lifeContext read the Vision Board and unlocked active goals; Buddy actions can check in vision cards and launch goal planning", async () => {
  const { writeGoals } = await import("../lib/goals");
  const { writeVision, readVision } = await import("../lib/vision");
  const { buddyContext } = await import("../lib/buddy");
  const { lifeContext } = await import("../lib/life");
  const { cleanActions } = await import("../lib/assistant");
  const { applyAction } = await import("../lib/apply-action");

  writeGoals([
    { id: "goal-funnel", horizon: "now", title: "Funnel", next: "Launch pricing", why: "First revenue", weeklyMin: 240, done: false },
    { id: "goal-ai-job", horizon: "short", title: "Land AI engineer role", next: "Build RAG eval benchmark", why: "Career", weeklyMin: 300, done: false },
  ]);
  writeVision([
    { id: "vis-ai", title: "Top 1% AI Engineer", why: "Master systems & get hired", color: "sky", goalId: "goal-ai-job", completed: [] },
  ]);

  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const { user, sources } = await buddyContext("what should I do today to reach my goals?", today);
  globalThis.fetch = realFetch;

  assert.match(user, /Top 1% AI Engineer/);
  assert.match(user, /Build RAG eval benchmark/);
  assert.match(user, /NOT on today's plan yet/);
  assert.ok(sources.includes("your vision board"));
  assert.ok(sources.includes("your active goals"));
  assert.ok(user.length <= 36_500, `context is ${user.length} chars`);

  const life = lifeContext(today);
  assert.match(life, /Top 1% AI Engineer/);

  // New Buddy actions: check_vision & plan_goal
  const cleaned = cleanActions([
    { type: "check_vision", visionId: "vis-ai", label: "Check in vision" },
    { type: "plan_goal", goalId: "goal-ai-job", note: "Build RAG eval benchmark for 60 min", label: "Plan AI goal" },
  ]);
  assert.equal(cleaned.length, 2);

  const missingVis = await applyAction(today, { type: "check_vision", visionId: "vis-missing" });
  assert.ok("error" in missingVis && missingVis.status === 404);

  const checked = await applyAction(today, { type: "check_vision", visionId: "vis-ai" });
  assert.ok("msg" in checked);
  assert.ok(readVision().find((v) => v.id === "vis-ai")?.completed.includes(today));

  const planned = await applyAction(today, { type: "plan_goal", goalId: "goal-ai-job", note: "Build RAG eval benchmark for 60 min" });
  assert.ok("href" in planned && planned.href?.includes("/calendar?replan="));
  assert.ok("href" in planned && planned.href?.includes("#plan"));

  // Edge cases: nonexistent goalId must fail 404 even if note is provided; unknown goalId on add_task is dropped;
  // worst-case buddyContext stays under 36_500 chars and still retains the newest conversation turn.
  const badPlanGoal = await applyAction(today, { type: "plan_goal", goalId: "goal-fake", note: "Do something" });
  assert.ok("error" in badPlanGoal && badPlanGoal.status === 404);
  const nonStringNote = await applyAction(today, { type: "plan_goal", goalId: "goal-ai-job", note: 12345 as unknown as string });
  assert.ok("href" in nonStringNote && nonStringNote.href?.includes("Build%20RAG%20eval%20benchmark"));

  const addedTask = await applyAction(today, { type: "add_task", title: "Ship Buddy check", goalId: "goal-does-not-exist" });
  assert.ok("msg" in addedTask);
  const { listTodos } = await import("../lib/todos");
  assert.equal(listTodos().find((t) => t.title === "Ship Buddy check")?.goalId, undefined);

  const { saveProfile } = await import("../lib/buddy");
  const { saveStage } = await import("../lib/life");
  saveProfile("p".repeat(5000));
  saveStage("s".repeat(4000));
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const heavy = await buddyContext("m".repeat(5000), today);
  globalThis.fetch = realFetch;
  assert.ok(heavy.user.length <= 36_500, `heavy buddyContext is ${heavy.user.length} chars`);
  assert.match(heavy.user, /You \(\d{4}-\d{2}-\d{2}\): 15 x/, "newest conversation turn is preserved under worst-case budget");
});
