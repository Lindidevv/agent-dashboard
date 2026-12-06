import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, task creation: nothing he said is lost or doubled, a failed model is an error and
// not a junk task, and a calendar that can't be read isn't treated as free time.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "task-creation-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "no-vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.GROQ_API_KEY = "test";

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
});

const groqAnswer = (content: string) =>
  (async (input: string | URL | Request) => {
    if (String(input).includes("api.groq.com")) return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    throw new Error("offline");
  }) as typeof fetch;

test("capture: no usable answer from the model is an error, not a task titled with the whole note", async () => {
  globalThis.fetch = groqAnswer("{}");
  const { capture } = await import("../lib/capture");
  await assert.rejects(capture("finish the essay and call the bank and buy milk"), /words are safe/);
  globalThis.fetch = realFetch;
});

test("capture: an impossible time (25:99) is dropped, a real one is padded", async () => {
  const { capture } = await import("../lib/capture");
  globalThis.fetch = groqAnswer(JSON.stringify({ kind: "event", title: "Gym", date: "2026-12-06", start: "25:99", end: null, location: null, priority: "none" }));
  const bad = await capture("gym at 25:99");
  globalThis.fetch = groqAnswer(JSON.stringify({ kind: "event", title: "Gym", date: "2026-12-06", start: "7:30", end: "8:30", location: null, priority: "none" }));
  const good = await capture("gym at 7:30");
  globalThis.fetch = realFetch;
  const json = JSON.stringify(bad);
  assert.ok(!json.includes("25:99"), json);
  assert.ok(JSON.stringify(good).includes("07:30"), JSON.stringify(good));
});

test("Say it: a task he already has open today isn't added a second time", async () => {
  const { applySay } = await import("../lib/say");
  const { listTodos } = await import("../lib/todos");
  const { coachNow } = await import("../lib/coach");
  const day = coachNow().day;
  await applySay([{ kind: "task", title: "Call the bank", day }]);
  const again = await applySay([{ kind: "task", title: "call the  bank", day }]);
  assert.equal(listTodos().filter((t) => /bank/i.test(t.title)).length, 1);
  assert.match(again[0].warn ?? "", /already/);
  assert.equal(again[0].undo, undefined, "undo would delete the one he had");
});

test("Say it: a block with no time, when the calendar can't be read, stays a task instead of landing on a busy hour", async () => {
  fs.writeFileSync(path.join(process.env.DATA_DIR!, "google.json"), JSON.stringify({ client_id: "fake", client_secret: "fake", refresh_token: "fake" }));
  globalThis.fetch = (async () => {
    throw new Error("Google is down");
  }) as typeof fetch;
  const { applySay } = await import("../lib/say");
  const { readPlan, activeBlocks } = await import("../lib/plan-store");
  const { coachNow } = await import("../lib/coach");
  const day = coachNow().day;
  const out = await applySay([{ kind: "block", title: "Deep work on the pitch", day, length: 60 }]);
  globalThis.fetch = realFetch;
  fs.rmSync(path.join(process.env.DATA_DIR!, "google.json"), { force: true });
  assert.equal(out[0].kind, "task");
  assert.match(out[0].warn ?? "", /calendar/i);
  assert.ok(!activeBlocks(readPlan(day)).some((b) => b.title === "Deep work on the pitch"));
});

test("Say it: items it couldn't find in his words are counted, not silently dropped", async () => {
  const { draftItems } = await import("../lib/say");
  const said = "finish the 383 pitch today";
  const raw = [
    { kind: "task", title: "Finish 383 pitch", quote: "finish the 383 pitch today" },
    { kind: "task", title: "Renew passport", quote: "renew my passport" },
  ];
  const items = raw.map((r) => ({ kind: "task" as const, title: r.title, day: "2026-12-05" }));
  const dropped: typeof items = [];
  const drafts = draftItems(raw, items, said, [], dropped);
  assert.deepEqual(drafts.map((d) => d.item.title), ["Finish 383 pitch"]);
  assert.deepEqual(dropped.map((d) => d.title), ["Renew passport"]);
});

test("TickTick: a task skipped for having no title is imported once it gets one", async () => {
  const { importTickTick, listTodos } = await import("../lib/todos");
  const base = { id: "tt-1", projectId: "p", allDay: true, priority: 0 };
  assert.equal(importTickTick([{ ...base, title: "   " }], "2026-12-05", "UTC"), 0);
  assert.equal(importTickTick([{ ...base, title: "Send the invoice" }], "2026-12-05", "UTC"), 1);
  assert.ok(listTodos().some((t) => t.title === "Send the invoice"));
});

test("idempotency: the same save id gives back the first answer", async () => {
  const { remember, remembered } = await import("../lib/idempotency");
  assert.equal(remembered("say", "abcdef12-3456"), null);
  remember("say", "abcdef12-3456", { results: [1] });
  assert.deepEqual(remembered("say", "abcdef12-3456"), { results: [1] });
  remember("say", "../../etc", { x: 1 });
  assert.equal(remembered("say", "../../etc"), null);
});

test("Say it route: a phone retry cannot create a second event while the first save is pending", async () => {
  const { POST } = await import("../app/api/say/route");
  const { coachNow } = await import("../lib/coach");
  const { saveCreds, forgetCreds } = await import("../lib/calendar");
  saveCreds({ client_id: "fake", client_secret: "fake", refresh_token: "fake" });
  let started!: () => void;
  const firstStarted = new Promise<void>((resolve) => { started = resolve; });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let events = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "fake", expires_in: 3600 });
    if (url.hostname !== "www.googleapis.com") throw new Error("Unexpected request");
    if (init?.method === "POST" && url.pathname.endsWith("/events")) {
      const id = ++events;
      if (id === 1) { started(); await pending; }
      return Response.json({ id: String(id) });
    }
    return Response.json({ timeZone: "UTC" });
  }) as typeof fetch;
  const request = () => new Request("http://fixture.test/api/say", { method: "POST", body: JSON.stringify({
    requestId: "go-retry-phone-001",
    items: [{ kind: "event", title: "Test appointment", date: coachNow().day, start: "10:00", end: "11:00" }],
  }) });
  const first = POST(request());
  try {
    await Promise.race([firstStarted, first.then(() => { throw new Error("The event was not sent"); })]);
    const overlap = await POST(request());
    assert.equal(overlap.status, 409);
    assert.equal(events, 1);
    release();
    const completed = await first;
    const replay = await POST(request());
    assert.equal(completed.status, 200);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), await completed.json());
    assert.equal(events, 1);
  } finally {
    release();
    await first;
    globalThis.fetch = realFetch;
    forgetCreds();
  }
});
