import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Mail, Sorted } from "../lib/gmail";

// 2026-12-07: tasks come mainly from memory (notes, captures, journal, vault pages, chats), email
// only for what's important or urgent from a real person, never ten copies of one alert, and the
// day plan links blocks to the tasks that already exist.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasks-memory-"));
process.env.DATA_DIR = dir;
process.env.MEMORY_VAULT_DIR = path.join(dir, "vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.GROQ_API_KEY = "mock-only";
const mailDir = path.join(dir, "mail");
fs.mkdirSync(mailDir, { recursive: true });

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true });
});

const reset = () => {
  for (const f of ["todos.json", "todos-imported.json", "memory-tasks.json"]) fs.rmSync(path.join(dir, f), { force: true });
};
const mail = (id: string, over: Partial<Mail> = {}): Mail => ({
  id, threadId: `thread-${id}`, from: "Arben Client", fromEmail: "arben@client.test",
  subject: "Contract", snippet: "Please sign the contract.", at: "2026-12-07T09:00:00Z", unread: true, attachments: [], ...over,
});
const fixture = (messages: Mail[]) => {
  const piles: Record<string, Sorted> = Object.fromEntries(messages.map((m) => [m.id, { pile: "reply", why: "fixture", at: m.at } as Sorted]));
  fs.writeFileSync(path.join(mailDir, "messages.json"), JSON.stringify({ messages }));
  fs.writeFileSync(path.join(mailDir, "piles.json"), JSON.stringify(piles));
  fs.writeFileSync(path.join(mailDir, "done.json"), "{}");
  fs.writeFileSync(path.join(mailDir, "profile.json"), JSON.stringify({ email: "lind@own.test" }));
};
const actions = (rows: { m: Mail; title: string; priority?: 2 | 3 }[]) =>
  fs.writeFileSync(path.join(mailDir, "priority-actions.json"), JSON.stringify(Object.fromEntries(rows.map(({ m, title, priority }) =>
    [m.id, { version: 2, id: m.id, at: m.at, needsAction: true, title, priority: priority ?? 3 }]))));

test("email: his own alerts and automated senders never become tasks", async () => {
  reset();
  const { importImportantMailTasks } = await import("../lib/mail-actions");
  const { listTodos } = await import("../lib/todos");
  const own = mail("own", { from: "Lind", fromEmail: "Lind@Own.test", subject: "383 monitor: news repricing failed" });
  const bot = mail("bot", { from: "GitHub", fromEmail: "notifications@github.com", subject: "Run failed: Fuel prices daily push" });
  const noreply = mail("noreply", { from: "Skool", fromEmail: "no-reply@skool.com", subject: "Your login code" });
  const person = mail("person");
  fixture([own, bot, noreply, person]);
  actions([{ m: own, title: "Inspect VPS journal" }, { m: bot, title: "Investigate Fuel prices failure" }, { m: noreply, title: "Log in to Skool" }, { m: person, title: "Sign the client contract" }]);
  assert.equal(importImportantMailTasks("2026-12-07"), 1);
  assert.deepEqual(listTodos().map((t) => t.title), ["Sign the client contract"]);
});

test("email: the same request from one sender in new threads, reworded, is one task", async () => {
  reset();
  const { importImportantMailTasks } = await import("../lib/mail-actions");
  const { listTodos } = await import("../lib/todos");
  const a = mail("a", { at: "2026-12-07T08:00:00Z" });
  const b = mail("b", { at: "2026-12-07T09:00:00Z" });
  const c = mail("c", { at: "2026-12-07T10:00:00Z" });
  const other = mail("other", { from: "Teuta", fromEmail: "teuta@school.test" });
  fixture([a, b, c, other]);
  actions([
    { m: a, title: "Sign the client contract" },
    { m: b, title: "Sign the contract for the client" },
    { m: c, title: "Sign client contract" },
    { m: other, title: "Sign the client contract" },
  ]);
  assert.equal(importImportantMailTasks("2026-12-07"), 2, "one per sender");
  assert.equal(listTodos().filter((t) => t.source === "email").length, 2);
});

test("email: at most three new email tasks a day, the urgent ones first", async () => {
  reset();
  const { importImportantMailTasks } = await import("../lib/mail-actions");
  const { listTodos } = await import("../lib/todos");
  const ms = ["one", "two", "three", "four", "five"].map((w, i) => mail(w, { fromEmail: `${w}@people.test`, at: `2026-12-07T0${i + 1}:00:00Z` }));
  fixture(ms);
  actions(ms.map((m, i) => ({ m, title: `Answer ${m.id} about the invoice ${["alpha", "beta", "gamma", "delta", "omega"][i]}`, priority: i === 4 ? 3 : 2 })));
  assert.equal(importImportantMailTasks("2026-12-07"), 3);
  const titles = listTodos().map((t) => t.title);
  assert.ok(titles.some((t) => t.includes("five")), "the urgent one is kept");
  assert.equal(importImportantMailTasks("2026-12-07"), 0, "the rest are not added later the same day");
});

const note = (rel: string, body: string) => {
  const p = path.join(dir, "vault", rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
};
// The model's answer, built from the notes it was shown (they come newest first): docOf finds a note's number.
type Shown = { n: number; title: string };
const groqReturns = (tasks: (docOf: (part: string) => number) => unknown[], seen?: (user: string) => void) => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes("api.groq.com")) {
      const body = JSON.parse(String(init?.body));
      const user = body.messages[1].content as string;
      seen?.(user);
      const notes = (JSON.parse(user) as { notes: Shown[] }).notes;
      const docOf = (part: string) => notes.find((x) => x.title.includes(part))?.n ?? -1;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ tasks: tasks(docOf) }) } }] });
    }
    throw new Error("offline");
  }) as typeof fetch;
};

test("memory: a next step written in his notes becomes one linked task; unquoted or repeated ones don't", async () => {
  reset();
  note("100 - Me/journal/2026-12-07.md", "# Journal\n\nTomorrow I have to send Dr. Krasniqi the clinic signup demo before Friday.\n");
  note("wiki/entities/Project - Kuvend.md", "# Kuvend\n\n## Current state\n\nNext: publish 0.2.0 to npm with the server mode fix.\n");
  fs.mkdirSync(mailDir, { recursive: true });
  fs.writeFileSync(path.join(mailDir, "messages.json"), JSON.stringify({ messages: [mail("m1", { subject: "Secret mail subject" })] }));
  const { addTodo, listTodos } = await import("../lib/todos");
  addTodo({ title: "Publish Kuvend 0.2.0 to npm", day: "2026-12-07" });
  const { invalidateMemory } = await import("../lib/memory");
  invalidateMemory();
  let prompt = "";
  groqReturns((docOf) => [
    { doc: docOf("journal"), title: "Send Dr. Krasniqi the clinic signup demo", why: "Promised in the journal", evidence: "send Dr. Krasniqi the clinic signup demo", priority: 3, minutes: 30, due: "2026-12-11" },
    { doc: docOf("Kuvend"), title: "Publish Kuvend 0.2.0 on npm", why: "Next step on the project page", evidence: "publish 0.2.0 to npm", priority: 2, minutes: 20 },
    { doc: docOf("journal"), title: "Learn Rust", why: "made up", evidence: "I will learn Rust", priority: 2, minutes: 60 },
  ], (u) => (prompt = u));
  const { refreshMemoryTasks } = await import("../lib/memory-tasks");
  const r = await refreshMemoryTasks("2026-12-07", new Date("2026-12-07T12:00:00Z"));
  assert.doesNotMatch(prompt, /Secret mail subject/, "mail is not a memory source for tasks");
  assert.match(prompt, /Dr\. Krasniqi/);
  assert.equal(r.added, 1);
  const t = listTodos().find((x) => x.source === "memory");
  assert.equal(t?.title, "Send Dr. Krasniqi the clinic signup demo");
  assert.equal(t?.priority, 3);
  assert.equal(t?.due, "2026-12-11");
  assert.match(t?.link ?? "", /^\/memory\?(item|doc)=/);
  assert.match(t?.notes ?? "", /Promised in the journal/);
  const again = await refreshMemoryTasks("2026-12-07", new Date("2026-12-07T15:00:00Z"));
  assert.equal(again.added, 0, "nothing new in memory, nothing new on the list");
  globalThis.fetch = realFetch;
});

test("memory: at most four new tasks a day", async () => {
  reset();
  const who = [["Arta", "cement"], ["Besa", "bricks"], ["Drin", "tiles"], ["Era", "paint"], ["Fatos", "glass"], ["Gent", "wood"], ["Hana", "pipes"], ["Ilir", "cables"]];
  note("notes/ideas.md", who.map(([n, w]) => `- I need to call ${n} about the ${w} order`).join("\n"));
  const { invalidateMemory } = await import("../lib/memory");
  invalidateMemory();
  groqReturns((docOf) => who.map(([n, w]) => ({ doc: docOf("ideas"), title: `Call ${n} about the ${w} order`, why: "note", evidence: `call ${n} about the ${w} order`, priority: 2, minutes: 15 })));
  const { refreshMemoryTasks } = await import("../lib/memory-tasks");
  const r = await refreshMemoryTasks("2026-12-08", new Date("2026-12-08T09:00:00Z"));
  assert.equal(r.added, 4);
  globalThis.fetch = realFetch;
});

test("plan: a block titled like an open task is linked to it instead of making a new task", async () => {
  reset();
  const { addTodo, listTodos } = await import("../lib/todos");
  const t = addTodo({ title: "Work on the clinic website: finish signup, deploy", day: "2026-12-07" });
  const { linkPlanTasks } = await import("../lib/plan-tasks");
  const [b] = linkPlanTasks("2026-12-07", [{ start: "09:00", end: "10:30", title: "Clinic website — finish signup and deploy", kind: "task" } as never]);
  assert.equal(b.taskId, t.id);
  assert.equal(listTodos().length, 1);
});

test("calendar: an extra account whose sign-in expired doesn't stop the day from being planned", async () => {
  fs.writeFileSync(path.join(dir, "google.json"), JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "main", scopes: ["calendar"] }));
  fs.mkdirSync(path.join(dir, "accounts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "accounts", "google-old.json"), JSON.stringify({ id: "google-old", provider: "google", email: "old@extra.test", addedAt: "2026-11-01T00:00:00Z", client_id: "c", client_secret: "s", refresh_token: "dead", scopes: ["calendar"] }));
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return String(init?.body).includes("refresh_token=main")
        ? Response.json({ access_token: "ok", expires_in: 3600 })
        : Response.json({ error_description: "Bad Request" }, { status: 400 });
    }
    if (url.includes("/users/me/settings/timezone")) return Response.json({ value: "UTC" });
    if (url.includes("/users/me/calendarList")) return Response.json({ items: [{ id: "primary", primary: true, selected: true }] });
    if (url.includes("/calendars/primary/events")) return Response.json({ items: [{ id: "e1", summary: "Exam", start: { dateTime: "2099-01-01T10:00:00Z" }, end: { dateTime: "2099-01-01T11:00:00Z" } }] });
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const { agenda } = await import("../lib/calendar");
  const a = await agenda(2, { strict: true });
  globalThis.fetch = realFetch;
  assert.deepEqual(a.skipped, ["old@extra.test"]);
  fs.rmSync(path.join(dir, "google.json"));
  fs.rmSync(path.join(dir, "accounts"), { recursive: true });
});
