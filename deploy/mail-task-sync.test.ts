import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Mail, Sorted } from "../lib/gmail";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-email-sync-test-"));
process.env.DATA_DIR = dir;
process.env.GROQ_API_KEY = "mock-only";
const mailDir = path.join(dir, "mail");
fs.mkdirSync(mailDir);
const { extractMailActions, importImportantMailTasks, readActions, refreshImportantMailTasks } = await import("../lib/mail-actions");
const { importTickTick, listTodos, removeTodo, updateTodo } = await import("../lib/todos");
const { syncDashboardTasks } = await import("../lib/task-sync");
const base: Mail = {
  id: "main-a", threadId: "shared-thread", from: "Client", fromEmail: "client@example.test",
  subject: "Changes to the client contract", snippet: "Please review and sign the contract by November 30.",
  at: "2026-11-26T09:00:00Z", unread: true, attachments: [],
};
const fixture = (messages: Mail[], done: string[] = []) => {
  const piles: Record<string, Sorted> = {};
  for (const m of messages) piles[m.id] = { pile: m.subject.startsWith("Receipt") ? "billing" : "reply", why: "fixture", at: m.at };
  fs.writeFileSync(path.join(mailDir, "messages.json"), JSON.stringify({ messages }));
  fs.writeFileSync(path.join(mailDir, "piles.json"), JSON.stringify(piles));
  fs.writeFileSync(path.join(mailDir, "done.json"), JSON.stringify(Object.fromEntries(done.map((id) => [id, base.at]))));
};
const putActions = (records: unknown[]) =>
  fs.writeFileSync(path.join(mailDir, "priority-actions.json"), JSON.stringify(Object.fromEntries(records.map((r) => [Reflect.get(r as object, "id"), r]))));
const suggested = (n: number, overrides: Record<string, unknown> = {}) => ({
  n, needs_action: true, title: "Sign the client contract", priority: 3,
  evidence: base.snippet, due: "2026-11-30", due_evidence: "by November 30", minutes: 20,
  ...overrides,
});

test("strict decisions skip dismissed mail, receipts and minor replies; malformed or missing decisions remain retryable", async (t) => {
  const receipt = { ...base, id: "receipt", subject: "Receipt for your invoice", snippet: "Paid. No further action." };
  const low = { ...base, id: "low", snippet: "If you have time, let me know your thoughts." };
  const malformed = { ...base, id: "malformed", subject: "Malformed provider response" };
  const omitted = { ...base, id: "omitted", subject: "Omitted provider response" };
  const dismissed = { ...base, id: "dismissed", subject: "Dismissed mail" };
  const messages = [base, receipt, low, malformed, omitted, dismissed];
  fixture(messages, [dismissed.id]);
  putActions([]);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    const text = JSON.parse(String(options?.body)).messages[1].content as string;
    const rows = JSON.parse(text) as { n: number; subject: string; snippet: string }[];
    assert.ok(!rows.some((r) => r.subject === dismissed.subject));
    const out = rows.flatMap(({ n, subject, snippet }) => {
      if (subject === receipt.subject) return [{ n, needs_action: false }];
      if (snippet === low.snippet) return [suggested(n, { priority: 1, evidence: low.snippet })];
      if (subject === malformed.subject) return [suggested(n, { needs_action: "false" })];
      if (subject === omitted.subject) return [];
      return [suggested(n)];
    });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: out }) } }] });
  };
  assert.equal(await extractMailActions("2026-11-26"), 3);
  assert.equal(calls, 1);
  const actions = readActions();
  assert.equal(actions["main-a"].due, "2026-11-30");
  assert.equal(actions.receipt.needsAction, false);
  assert.equal(actions.low.needsAction, false);
  assert.equal(actions.malformed, undefined);
  assert.equal(actions.omitted, undefined);
});

test("not loading Today still produces exactly one linked TickTick task for an active thread; verified tasks survive an uncertain create", async (t) => {
  const repeat = { ...base, id: "main-b", at: "2026-11-26T10:00:00Z" };
  const legacy = { ...base, id: "legacy", threadId: "legacy-thread" };
  const dismissed = { ...base, id: "dismissed", threadId: "dismissed-thread" };
  fixture([repeat, base, legacy, dismissed], [dismissed.id]);
  putActions([base, repeat, dismissed].map((m) => ({
    id: m.id, needsAction: true, title: "Sign the client contract", priority: 3, at: base.at,
    version: 2, due: "2026-11-30",
  })));
  fs.writeFileSync(path.join(mailDir, "actions.json"), JSON.stringify({ legacy: { id: legacy.id, needsAction: true, title: "Do not import an unverified old decision", at: legacy.at } }));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response(null, { status: 429 });
  assert.deepEqual(await refreshImportantMailTasks("2026-11-26"), { classified: 0, added: 1 });
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
  const todo = listTodos()[0];
  assert.equal(todo.due, "2026-11-30");
  assert.equal(todo.priority, 3);
  assert.match(todo.link!, /shared-thread$/);
  assert.ok(fs.existsSync(path.join(dir, "todos-imported.json")));

  fs.writeFileSync(path.join(dir, "ticktick.json"), JSON.stringify({ client_id: "fixture", access_token: "fixture" }));
  const remote: Record<string, unknown>[] = [];
  let creates = 0;
  globalThis.fetch = async (url, options) => {
    const endpoint = new URL(String(url)).pathname.substring("/open/v1".length);
    if (endpoint === "/project") return Response.json([{ id: "inbox-fixture", name: "Inbox" }]);
    if (endpoint === "/task/filter") return Response.json(remote);
    if (endpoint === "/project/inbox-fixture/data") return Response.json({ tasks: remote });
    if (endpoint === "/task") {
      creates++;
      assert.equal(JSON.parse(String(options?.body)).projectId, "inbox-fixture");
      remote.push({ ...JSON.parse(String(options?.body)), id: "remote-1" });
      throw new Error("connection lost after remote write");
    }
    if (endpoint === "/task/remote-1") return Response.json(remote[0] = JSON.parse(String(options?.body)));
    if (endpoint === "/project/inbox-fixture/task/remote-1") return Response.json(remote[0]);
    throw new Error("unexpected fixture endpoint");
  };
  assert.match((await syncDashboardTasks()).errors[todo.id], /connection lost/);
  // The Today loader may see the remote record before background recovery.
  assert.equal(importTickTick([{
    id: "remote-1", projectId: "inbox-fixture", title: todo.title, content: String(remote[0].content),
    due: "2026-11-30", allDay: true, priority: 5,
  }], "2026-11-26", "Europe/Belgrade"), 0);
  assert.equal(listTodos().length, 1);
  assert.deepEqual((await syncDashboardTasks()).errors, {});
  assert.equal(creates, 1);
  assert.equal(listTodos()[0].ticktick?.id, "remote-1");

  assert.ok(removeTodo(todo.id));
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
});

test("a new important request may be filed after a previous task in that thread was completed", () => {
  fs.rmSync(path.join(dir, "todos.json"), { force: true });
  fs.rmSync(path.join(dir, "todos-imported.json"), { force: true });
  const original = { ...base, id: "completed-original-request" };
  const followUp = { ...base, id: "follow-up", at: "2026-11-27T09:00:00Z" };
  fixture([original]);
  const action = (m: Mail, title: string) => ({ version: 2, id: m.id, at: m.at, needsAction: true, title, priority: 3 });
  putActions([action(original, "Sign the client contract")]);
  assert.equal(importImportantMailTasks("2026-11-26"), 1);
  updateTodo(listTodos()[0].id, { done: true });
  fixture([followUp, original]);
  putActions([action(original, "Sign the client contract"), action(followUp, "Review the signed contract")]);
  assert.equal(importImportantMailTasks("2026-11-27"), 1);
  assert.equal(listTodos().filter((x) => !x.done)[0].title, "Review the signed contract");
});

test("a revision and an invoice in one active conversation both become tasks", () => {
  fs.rmSync(path.join(dir, "todos.json"), { force: true });
  fs.rmSync(path.join(dir, "todos-imported.json"), { force: true });
  const revise = { ...base, id: "active-revision" };
  const invoice = { ...base, id: "active-invoice", at: "2026-11-26T10:00:00Z" };
  fixture([revise, invoice]);
  putActions([revise, invoice].map((m, i) => ({
    version: 2, id: m.id, at: m.at, needsAction: true, title: i ? "Send the invoice" : "Revise the contract", priority: 3,
  })));
  assert.equal(importImportantMailTasks("2026-11-26"), 2);
  assert.deepEqual(listTodos().map((t) => t.title).sort(), ["Revise the contract", "Send the invoice"]);
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
});

test("a repeated action can safely adopt a newer email deadline without overriding edited dates", () => {
  fs.rmSync(path.join(dir, "todos.json"), { force: true });
  fs.rmSync(path.join(dir, "todos-imported.json"), { force: true });
  const first = { ...base, id: "first-deadline" };
  const second = { ...base, id: "changed-deadline", at: "2026-11-26T12:00:00Z" };
  const third = { ...base, id: "changed-after-edit", at: "2026-11-26T13:00:00Z" };
  const lateAnalysis = { ...base, id: "late-analysis", at: "2026-11-26T11:00:00Z" };
  const action = (m: Mail, due: string) => ({
    version: 2, id: m.id, at: m.at, needsAction: true, title: "Sign the client contract", priority: 3, due,
  });
  fixture([first]);
  putActions([action(first, "2026-11-30")]);
  assert.equal(importImportantMailTasks("2026-11-26"), 1);
  const id = listTodos()[0].id;
  fixture([first, second]);
  putActions([action(first, "2026-11-30"), action(second, "2026-11-29")]);
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
  assert.equal(listTodos()[0].due, "2026-11-29");
  assert.equal(listTodos()[0].day, "2026-11-30"); // preserve the scheduled day

  fixture([first, second, lateAnalysis]);
  putActions([action(first, "2026-11-30"), action(second, "2026-11-29"), action(lateAnalysis, "2026-12-04")]);
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
  assert.equal(listTodos()[0].due, "2026-11-29");

  updateTodo(id, { title: "My edited title", due: "2026-11-28", day: "2026-11-27" });
  fixture([first, second, third, lateAnalysis]);
  putActions([action(first, "2026-11-30"), action(second, "2026-11-29"), action(third, "2026-12-01"), action(lateAnalysis, "2026-12-04")]);
  assert.equal(importImportantMailTasks("2026-11-26"), 0);
  assert.deepEqual(listTodos().map(({ title, due, day }) => ({ title, due, day })), [
    { title: "My edited title", due: "2026-11-28", day: "2026-11-27" },
  ]);
});


test("an initial deadline survives a newer reminder that omits it", () => {
  fs.rmSync(path.join(dir, "todos.json"), { force: true });
  fs.rmSync(path.join(dir, "todos-imported.json"), { force: true });
  const first = { ...base, id: "deadline-original" };
  const reminder = { ...base, id: "deadline-reminder", at: "2026-11-26T12:00:00Z" };
  const action = (m: Mail) => ({ version: 2, id: m.id, at: m.at, needsAction: true, title: "Send the new proposal", priority: 3 });
  fixture([reminder, first]);
  putActions([action(reminder), { ...action(first), due: "2026-11-30" }]);
  assert.equal(importImportantMailTasks("2026-11-26"), 1);
  assert.equal(listTodos()[0].due, "2026-11-30");
});
