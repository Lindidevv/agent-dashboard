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
