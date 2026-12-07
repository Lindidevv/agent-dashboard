import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Todo } from "../lib/todos";

// 2026-12-07 (Lind: "the journal goes in as memory, the pipeline knows what I did today, this week and
// this month, hard tasks get big focus windows and easy ones small, and Google Calendar and TickTick
// don't interfere"): the work timeline, journal-fed tasks, effort-sized blocks, one copy of each event.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "timeline-planner-"));
process.env.DATA_DIR = dir;
process.env.MEMORY_VAULT_DIR = path.join(dir, "vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.GROQ_API_KEY = "mock-only";
process.env.PLAN_FOCUS_HOURS = "09:00-13:00";

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true });
});
const reset = () => {
  for (const f of ["todos.json", "memory-tasks.json"]) fs.rmSync(path.join(dir, f), { force: true });
  fs.rmSync(path.join(dir, "journal"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, "buddy"), { recursive: true, force: true });
};

const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id, title: id, priority: 1, estimateMin: 30, day: "2026-12-08", subtasks: [], done: false,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", source: "dashboard", ...over,
});
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

test("effort: what was judged wins; otherwise an hour or more, or three steps, is deep work", async () => {
  const { effortOf } = await import("../lib/todos");
  assert.equal(effortOf(todo("a", { estimateMin: 120 })), "deep");
  assert.equal(effortOf(todo("b", { estimateMin: 20 })), "light");
  assert.equal(effortOf(todo("c", { estimateMin: 20, subtasks: [1, 2, 3].map((i) => ({ id: `s${i}`, title: `s${i}`, done: false })) })), "deep");
  assert.equal(effortOf(todo("d", { estimateMin: 120, effort: "light" })), "light");
});

test("plan: deep work gets long sessions in the focus window, light work short ones in the gaps", async () => {
  const { draftSchedule } = await import("../lib/planner-schedule");
  const study = todo("study", { title: "Study for the database exam", estimateMin: 180, priority: 2, effort: "deep" });
  const email = todo("email", { title: "Reply to the professor", estimateMin: 15, priority: 2, effort: "light" });
  const form = todo("form", { title: "Fill the scholarship form", estimateMin: 30, priority: 1, effort: "light" });
  // Free: 08:00-12:00 and 12:30-18:00 (a lecture 12:00-12:30).
  const r = draftSchedule("2026-12-08", [{ start: 480, end: 720 }, { start: 750, end: 1080 }], [email, form, study], [], new Set(), [], []);
  const of = (id: string) => r.blocks.filter((b) => b.taskId === id);
  const sessions = of("study");
  assert.ok(sessions.length >= 2, "180 minutes of deep work is split into sessions");
  assert.ok(sessions.every((b) => mins(b.end) - mins(b.start) <= 120 && mins(b.end) - mins(b.start) >= 45), "deep sessions are 45–120 minutes");
  assert.equal(sessions[0].start, "09:00", "the first deep session opens the focus window");
  assert.equal(mins(sessions[0].end) - mins(sessions[0].start), 120);
  for (const id of ["email", "form"]) {
    const [b] = of(id);
    assert.ok(b, `${id} is planned`);
    assert.ok(mins(b.end) - mins(b.start) <= 45, "light work is short");
    assert.ok(!(mins(b.start) >= 540 && mins(b.start) < 780), `${id} stays out of the focus window when there's room elsewhere`);
  }
  // No two blocks overlap.
  const sorted = [...r.blocks].sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].start >= sorted[i - 1].end, "blocks don't overlap");
});

test("plan: a short task takes the tightest gap, leaving the long stretch for deep work", async () => {
  const { draftSchedule } = await import("../lib/planner-schedule");
  const call = todo("call", { title: "Call the bank", estimateMin: 30, priority: 2, effort: "light" });
  const build = todo("build", { title: "Build the signup flow", estimateMin: 120, priority: 1, effort: "deep" });
  // 09:00-13:00 is the focus stretch; 14:00-14:30 is a half-hour gap.
  const r = draftSchedule("2026-12-08", [{ start: 540, end: 780 }, { start: 840, end: 870 }], [call, build], [], new Set(), [], []);
  assert.equal(r.blocks.find((b) => b.taskId === "call")?.start, "14:00");
  const deep = r.blocks.find((b) => b.taskId === "build");
  assert.equal(deep?.start, "09:00");
  assert.equal(deep?.end, "11:00");
});

test("plan: an urgent small task still goes before deep work that can wait", async () => {
  const { placementOrder } = await import("../lib/planner-schedule");
  const someday = todo("someday", { estimateMin: 120, priority: 1, effort: "deep" });
  const urgent = todo("urgent", { estimateMin: 15, priority: 3, effort: "light" });
  const goalWork = todo("goal", { estimateMin: 90, priority: 1, goalId: "goal-1", effort: "deep" });
  assert.deepEqual(placementOrder([someday, urgent, goalWork], "2026-12-08").map((t) => t.id), ["goal", "urgent", "someday"]);
});

test("timeline: today, the week and the month in his own data", async () => {
  reset();
  const { addEntry } = await import("../lib/journal");
  const { addTodo, updateTodo } = await import("../lib/todos");
  addEntry("2026-12-07", "Finished the clinic landing page. Tomorrow I have to study chapter 4 for databases.", "voice");
  addEntry("2026-12-07", "Feeling behind on the algorithms exam.", "buddy");
  const done = addTodo({ title: "Ship the clinic landing page", day: "2026-12-07" });
  updateTodo(done.id, { done: true });
  addTodo({ title: "Study chapter 4 for databases", day: "2026-12-07", due: "2026-12-10", estimateMin: 120, effort: "deep" });
  const { workTimeline } = await import("../lib/timeline");
  const text = workTimeline(new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date()));
  assert.match(text, /TODAY/);
  assert.match(text, /THIS WEEK/);
  assert.match(text, /THIS MONTH BY GOAL/);
  assert.match(text, /DEADLINES AHEAD:[\s\S]*Study chapter 4 for databases \[deep, 120m\]/);
});

test("memory: what he told the journal and the Buddy becomes tasks, sized and judged against the timeline", async () => {
  reset();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date());
  const { addEntry } = await import("../lib/journal");
  addEntry(today, "Long day, the lab went fine.", "voice");
  // What he told the Buddy lives in its thread; Memory makes one "Buddy talk" record a day from it.
  fs.mkdirSync(path.join(dir, "buddy"), { recursive: true });
  fs.writeFileSync(path.join(dir, "buddy", "thread.json"), JSON.stringify([
    { role: "lind", text: "Tomorrow I need to finish the ER diagram for the database project before the lab.", at: new Date().toISOString() },
    { role: "buddy", text: "Put it first thing, it's the hard one.", at: new Date().toISOString() },
  ]));
  const { invalidateMemory } = await import("../lib/memory");
  invalidateMemory();
  let prompt = "";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("api.groq.com")) {
      const user = JSON.parse(String(init?.body)).messages[1].content as string;
      prompt = user;
      const notes = (JSON.parse(user) as { notes: { n: number; kind: string; text: string }[] }).notes;
      const n = notes.find((x) => x.kind === "journal" && x.text.includes("ER diagram"))?.n ?? -1;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ tasks: [
        { doc: n, title: "Finish the ER diagram for the database project", why: "Told the Buddy", evidence: "finish the ER diagram for the database project", priority: 2, minutes: 120, effort: "deep" },
      ] }) } }] });
    }
    throw new Error("offline");
  }) as typeof fetch;
  const { refreshMemoryTasks } = await import("../lib/memory-tasks");
  const r = await refreshMemoryTasks(today, new Date());
  globalThis.fetch = realFetch;
  assert.match(prompt, /"timeline"/, "the model sees his timeline");
  assert.match(prompt, /ER diagram/, "the Buddy journal is a source");
  assert.equal(r.added, 1);
  const { listTodos } = await import("../lib/todos");
  const t = listTodos().find((x) => x.source === "memory");
  assert.equal(t?.effort, "deep");
  assert.equal(t?.estimateMin, 120);
});

test("calendar: the same calendar reached twice shows each event once, keeping the plan tag", async () => {
  fs.writeFileSync(path.join(dir, "google.json"), JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "main", scopes: ["calendar"] }));
  fs.mkdirSync(path.join(dir, "accounts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "accounts", "google-same.json"), JSON.stringify({ id: "google-same", provider: "google", email: "me@main.test", addedAt: "2026-11-01T00:00:00Z", client_id: "c", client_secret: "s", refresh_token: "main", scopes: ["calendar"] }));
  const items = [
    { id: "lecture", summary: "Databases (Lecture)", start: { dateTime: "2099-01-01T10:00:00Z" }, end: { dateTime: "2099-01-01T11:00:00Z" } },
    { id: "block", summary: "Study chapter 4", start: { dateTime: "2099-01-01T12:00:00Z" }, end: { dateTime: "2099-01-01T14:00:00Z" }, extendedProperties: { private: { agentDashPlan: "2099-01-01", blockId: "b1" } } },
  ];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "ok", expires_in: 3600 });
    if (url.includes("/users/me/settings/timezone")) return Response.json({ value: "UTC" });
    if (url.includes("/users/me/calendarList")) return Response.json({ items: [{ id: "primary", primary: true, selected: true }] });
    if (url.includes("/calendars/primary/events")) return Response.json({ items });
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const { agenda } = await import("../lib/calendar");
  const a = await agenda(2, { strict: true });
  globalThis.fetch = realFetch;
  fs.rmSync(path.join(dir, "google.json"));
  fs.rmSync(path.join(dir, "accounts"), { recursive: true });
  assert.equal(a.events.length, 2);
  assert.equal(a.events.find((e) => e.title === "Study chapter 4")?.planned, true);
});

test("say: his own study time at a named hour is a block with its task, not a calendar appointment", async () => {
  const { cleanItems } = await import("../lib/say");
  const items = cleanItems([{ kind: "block", title: "Study algorithms", day: "2099-01-01", start: "16:00", length: 120, effort: "deep" }], "2026-12-07", new Set());
  assert.equal(items[0].kind, "block");
  assert.equal((items[0] as { effort?: string }).effort, "deep");
});
