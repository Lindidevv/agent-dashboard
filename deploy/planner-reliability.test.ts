import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "daily-planner-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.PLAN_DAY_START = "08:00";
process.env.PLAN_DAY_END = "12:00";
process.env.GROQ_API_KEY = "test";
process.env.SOL_ENABLED = "0";

const { POST } = await import("../app/api/plan/route");
const { POST: APPLY } = await import("../app/api/plan/apply/route");
const { addTodo, removeTodo, updateTodo } = await import("../lib/todos");
const { forgetCreds, saveCreds } = await import("../lib/calendar");
const { planDay, today } = await import("../lib/planner");
const { readPlan, savePlan, setBlockStatus, restorePlan } = await import("../lib/plan-store");
const { runAs, userTenant } = await import("../lib/tenant");

const DAY = "2026-11-26";
const calendarEvent = (id: string, start: string, end: string, allDay = false) => ({
  id, summary: id,
  start: allDay ? { date: start } : { dateTime: start },
  end: allDay ? { date: end } : { dateTime: end },
});
let events: ReturnType<typeof calendarEvent>[] = [];
let requestBody = "";
let answer: unknown = null;
let calendarError = false;
let onCalendarRead: (() => void) | undefined;
let calendarWrites: string[] = [];
let failEventPage = false;
let calendarDirectoryPaged = false;
let nextEvents: ReturnType<typeof calendarEvent>[] | undefined;
let onModel: (() => void) | undefined;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (request: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(request));
  if (url.hostname === "oauth2.googleapis.com") {
    return Response.json({ access_token: "test", expires_in: 3600 });
  }
  if (url.hostname === "www.googleapis.com") {
    if (url.pathname.endsWith("/users/me/calendarList")) {
      if (calendarError) return Response.json({ error: { message: "Calendar source unavailable" } }, { status: 503 });
      if (calendarDirectoryPaged && url.searchParams.has("pageToken")) return Response.json({ items: [{ id: "other", selected: true }] });
      return Response.json({ items: [{ id: "primary", primary: true }], nextPageToken: calendarDirectoryPaged ? "more-cals" : undefined });
    }
    if (url.pathname.endsWith("/events")) {
      if (init?.method && init.method !== "GET") calendarWrites.push(init.method);
      onCalendarRead?.();
      if (calendarDirectoryPaged && url.pathname.includes("/other/events")) return Response.json({ items: [calendarEvent("Second calendar", `${DAY}T08:00:00Z`, `${DAY}T09:00:00Z`)] });
      if (url.searchParams.has("pageToken")) {
        if (failEventPage) return Response.json({}, { status: 503 });
        return Response.json({ items: nextEvents });
      }
      return Response.json({ items: events, nextPageToken: nextEvents ? "next" : undefined });
    }
    return Response.json({ timeZone: "UTC" });
  }
  if (url.hostname === "api.groq.com") {
    requestBody = String(init?.body);
    onModel?.();
    return answer
      ? Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
      : Response.json({}, { status: 429 });
  }
  throw new Error(`Unexpected test request: ${url.hostname}`);
}) as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });

const draft = async (note = "") => {
  const r = await POST(new Request("http://fixture.test/api/plan", { method: "POST", body: JSON.stringify({ note }) }));
  assert.equal(r.status, 200);
  return await r.json() as Awaited<ReturnType<typeof planDay>>;
};
const setClock = (ctx: TestContext, time = "07:30") => {
  ctx.mock.timers.enable({ apis: ["Date"], now: new Date(`${DAY}T${time}:00Z`) });
};

test("provider outage proposes a safe draft, stays around overnight and timed commitments, and does not pull work from yesterday", async (ctx) => {
  setClock(ctx);
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  events = [
    calendarEvent("overnight commitment", "2026-11-25T23:00:00Z", `${DAY}T09:00:00Z`),
    calendarEvent("fixed meeting", `${DAY}T09:45:00Z`, `${DAY}T10:30:00Z`),
    calendarEvent("remember the date", "2026-11-25", "2026-11-27", true),
  ];
  const deadline = addTodo({ title: "Hand in assignment", day: DAY, due: `${DAY}T09:45`, estimateMin: 30 });
  const high = addTodo({ title: "Review partnership", day: DAY, priority: 3, estimateMin: 45 });
  const old = addTodo({ title: "Yesterday's unfinished task", day: "2026-11-25", priority: 3 });
  try {
    const p = await draft("Check my exam time before mailing anyone");
    assert.equal(p.model, "local fallback");
    assert.match(p.summary, /notes? (?:was|were) not applied/i);
    assert.deepEqual(p.blocks.map((b) => [b.taskId, b.start, b.end]), [
      [deadline.id, "09:00", "09:30"], [high.id, "10:30", "11:15"],
    ]);
    assert.match(requestBody, /remember the date/);
    assert.doesNotMatch(requestBody, /Yesterday's unfinished task/);
    assert.equal(readPlan(DAY), null, "proposal is read-only");
  } finally {
    forgetCreds();
    for (const id of [deadline.id, high.id, old.id]) removeTodo(id);
    events = [];
  }
});

test("invalid model blocks cannot replace a deadline task or become orphans, and leftover work is visible", async (ctx) => {
  setClock(ctx);
  const urgent = addTodo({ title: "Before 9", day: DAY, due: `${DAY}T09:00`, estimateMin: 45 });
  const impossible = addTodo({ title: "Impossible deadline", day: DAY, due: `${DAY}T08:12`, estimateMin: 30 });
  const ordinary = addTodo({ title: "Read paper", day: DAY, estimateMin: 30 });
  answer = { summary: { leaked: "not a summary" }, blocks: [
    { title: "Do it late", kind: "task", start: "09:00", end: "09:45", taskId: urgent.id },
    { title: "Invented", kind: "task", start: "09:00", end: "10:00", taskId: "unknown" },
    { title: "Broken clock", kind: "break", start: "09:90", end: "10:45" },
    { title: "First session", kind: "task", start: "10:00", end: "10:30", taskId: ordinary.id },
    { title: "Extra session", kind: "task", start: "10:30", end: "11:00", taskId: ordinary.id },
  ] };
  try {
    const p = await draft();
    assert.deepEqual(p.blocks.map((b) => [b.taskId, b.start, b.end]), [
      [urgent.id, "08:00", "08:45"], [ordinary.id, "10:00", "10:30"],
    ]);
    assert.match(p.summary, /Impossible deadline/);
    assert.doesNotMatch(p.summary, /object Object/);
  } finally {
    answer = null;
    for (const id of [urgent.id, impossible.id, ordinary.id]) removeTodo(id);
  }
});

test("a failed calendar read is not treated as an empty calendar", async (ctx) => {
  setClock(ctx);
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  calendarError = true;
  requestBody = "";
  const work = addTodo({ title: "Do not schedule around unknown appointments", day: DAY, estimateMin: 30 });
  try {
    const p = await draft();
    assert.deepEqual(p.blocks, []);
    assert.match(p.summary, /calendar.*could not be verified/i);
    assert.equal(requestBody, "");
  } finally {
    removeTodo(work.id);
    calendarError = false;
    forgetCreds();
  }
});

test("a slow model cannot book in the past or unreserve kept work", async (ctx) => {
  setClock(ctx, "08:00");
  const todo = addTodo({ title: "Test reliability", day: DAY, estimateMin: 30 });
  const kept = { blockId: "kept", kind: "focus" as const, title: "Already reserved", start: "08:45", end: "09:30" };
  answer = { summary: "Old plan", blocks: [{ title: "Too early", kind: "task", start: "08:00", end: "08:30", taskId: todo.id }] };
  onModel = () => ctx.mock.timers.setTime(new Date(`${DAY}T08:35:00Z`).getTime());
  try {
    const p = await planDay("", { keep: [kept] });
    assert.deepEqual(p.blocks.map((b) => [b.title, b.start, b.end]), [
      ["Already reserved", "08:45", "09:30"], ["Test reliability", "09:30", "10:00"],
    ]);
  } finally {
    onModel = undefined;
    answer = null;
    removeTodo(todo.id);
  }
});

test("an account without a connected calendar keeps its own timezone and current day", async (ctx) => {
  setClock(ctx, "07:30");
  const tenant = userTenant({ id: "west-test", name: "West", tz: "Pacific/Honolulu" });
  const p = await runAs(tenant, () => draft());
  assert.equal(p.tz, "Pacific/Honolulu");
  assert.equal(p.day, "2026-11-25");
});

test("the planner verifies every appointment page without making the overview discard available events", async (ctx) => {
  setClock(ctx);
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  const event = (title: string, start: string, end: string) => calendarEvent(title, `${DAY}T${start}:00Z`, `${DAY}T${end}:00Z`);
  events = [event("First appointment", "08:00", "09:00")];
  nextEvents = [event("Next page appointment", "09:00", "10:00")];
  const work = addTodo({ title: "Schedule after both pages", day: DAY, estimateMin: 30 });
  try {
    const verified = await draft();
    assert.equal(verified.blocks.find((b) => b.taskId === work.id)?.start, "10:00");
    failEventPage = true;
    const partialView = await today();
    assert.deepEqual(partialView.events.map((e) => e.title), ["First appointment"]);
    const incomplete = await draft();
    assert.deepEqual(incomplete.blocks, []);
    assert.match(incomplete.summary, /calendar.*could not be verified/i);
  } finally {
    removeTodo(work.id);
    forgetCreds();
    events = [];
    nextEvents = undefined;
    failEventPage = false;
  }
});

test("automatic replanning does not re-add a missed task; manual planning can intentionally pick it up", async (ctx) => {
  setClock(ctx, "09:00");
  const work = addTodo({ title: "My skipped work", day: DAY, priority: 3, estimateMin: 30 });
  const fresh = addTodo({ title: "Fresh work to fit", day: DAY, estimateMin: 30 });
  savePlan(DAY, [{ blockId: "missed-work", title: work.title, taskId: work.id, kind: "task", start: "08:00", end: "08:30" }]);
  try {
    assert.deepEqual((await planDay("", { skipMissedToday: true })).blocks.map((b) => b.taskId), [fresh.id]);
    assert.ok((await draft()).blocks.some((b) => b.taskId === work.id));
    assert.equal(readPlan(DAY)?.blocks[0].status, "planned", "drafting must not change the historical block");
  } finally {
    removeTodo(work.id);
    removeTodo(fresh.id);
  }
});

test("work completed while the model thinks is not reintroduced into the draft", async (ctx) => {
  setClock(ctx, "08:00");
  const old = addTodo({ title: "Finish while model thinks", day: DAY, priority: 3, estimateMin: 30 });
  const remaining = addTodo({ title: "Still needs a slot", day: DAY, estimateMin: 30 });
  answer = { blocks: [{ title: old.title, kind: "task", start: "08:00", end: "08:30", taskId: old.id }] };
  onModel = () => { updateTodo(old.id, { done: true }); };
  try {
    assert.deepEqual((await draft()).blocks.map((b) => b.taskId), [remaining.id]);
  } finally {
    answer = null;
    onModel = undefined;
    removeTodo(old.id);
    removeTodo(remaining.id);
  }
});

const apply = (body: object) => APPLY(new Request("http://fixture.test/api/plan/apply", { method: "POST", body: JSON.stringify(body) }));

test("applying a fresh draft preserves running, completed and elapsed sessions", async (ctx) => {
  setClock(ctx, "09:00");
  const old = [
    { blockId: "finished-history", kind: "focus" as const, title: "Finished history", start: "08:00", end: "08:15" },
    { blockId: "elapsed-history", kind: "focus" as const, title: "Elapsed history", start: "08:15", end: "08:30" },
    { blockId: "running-now", kind: "focus" as const, title: "Running", start: "08:30", end: "09:30" },
  ];
  savePlan(DAY, old);
  setBlockStatus(DAY, old[0].blockId, "done");
  setBlockStatus(DAY, old[2].blockId, "start");
  const todo = addTodo({ title: "Plan after the running session", day: DAY, estimateMin: 30 });
  try {
    const p = await draft();
    assert.equal(p.blocks.find((b) => b.taskId === todo.id)?.start, "09:30");
    const r = await apply(p);
    assert.equal(r.status, 200);
    assert.deepEqual(readPlan(DAY)?.blocks.map((b) => [b.title, b.status]), [
      ["Finished history", "done"], ["Elapsed history", "planned"], ["Running", "running"], [todo.title, "planned"],
    ]);
  } finally {
    removeTodo(todo.id);
    restorePlan(DAY, null);
  }
});

test("applying after a calendar change or time change refuses the stale draft without a write", async (ctx) => {
  setClock(ctx, "08:00");
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  const todo = addTodo({ title: "Do not overlap a new appointment", day: DAY, estimateMin: 30 });
  calendarWrites = [];
  try {
    const p = await draft();
    assert.equal(p.blocks[0]?.start, "08:00");
    events = [calendarEvent("new appointment", `${DAY}T08:00:00Z`, `${DAY}T09:00:00Z`)];
    assert.equal((await apply(p)).status, 409);
    assert.equal(readPlan(DAY), null);
    events = [];
    ctx.mock.timers.setTime(new Date(`${DAY}T08:05:00Z`).getTime());
    assert.equal((await apply(p)).status, 409);
    ctx.mock.timers.setTime(new Date("2026-11-27T07:30:00Z").getTime());
    assert.equal((await apply(p)).status, 409);
    assert.equal(readPlan(DAY), null);
    assert.deepEqual(calendarWrites, []);
  } finally {
    removeTodo(todo.id);
    forgetCreds();
    events = [];
    restorePlan(DAY, null);
  }
});

test("applying only saves if the day plan is unchanged, even if changed during calendar lookup", async (ctx) => {
  setClock(ctx, "08:00");
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  const todo = addTodo({ title: "Draft candidate", day: DAY, estimateMin: 30 });
  try {
    const p = await draft();
    onCalendarRead = () => {
      onCalendarRead = undefined;
      savePlan(DAY, [{ blockId: "other-edit", title: "Concurrent change", kind: "focus", start: "10:00", end: "10:30" }]);
    };
    assert.equal((await apply(p)).status, 409);
    assert.equal(readPlan(DAY)?.blocks[0]?.title, "Concurrent change");
    assert.deepEqual(calendarWrites, []);
  } finally {
    onCalendarRead = undefined;
    removeTodo(todo.id);
    forgetCreds();
    restorePlan(DAY, null);
  }
});

test("a 120-minute task fits an exact two-hour window before its hard deadline", async (ctx) => {
  setClock(ctx, "08:00");
  const todo = addTodo({ title: "Apply before deadline", day: DAY, estimateMin: 120, due: `${DAY}T10:00` });
  try {
    const p = await draft();
    // 2026-12-07: two hours of work is deep work, one unbroken session (it was 90 + 30 before).
    assert.deepEqual(p.blocks.map((b) => [b.start, b.end]), [["08:00", "10:00"]]);
    assert.doesNotMatch(p.summary, /Not fully scheduled/);
  } finally {
    removeTodo(todo.id);
  }
});

test("draft and apply share the same new-block limit and never truncate accepted input", async (ctx) => {
  setClock(ctx, "08:00");
  process.env.PLAN_DAY_END = "23:00";
  const todos = Array.from({ length: 35 }, (_, i) => addTodo({ title: `Tiny work ${i}`, day: DAY, estimateMin: 15 }));
  try {
    const p = await draft();
    assert.equal(p.blocks.length, 30);
    assert.match(p.summary, /Not fully scheduled/);
    const overflow = { ...p, blocks: [...p.blocks, { ...p.blocks[0], start: "22:30", end: "22:45", title: "Extra" }] };
    assert.equal((await apply(overflow)).status, 400);
    assert.equal(readPlan(DAY), null);
    assert.equal((await apply(p)).status, 200);
    assert.equal(readPlan(DAY)?.blocks.length, 30);
  } finally {
    process.env.PLAN_DAY_END = "12:00";
    for (const item of todos) removeTodo(item.id);
    restorePlan(DAY, null);
  }
});

test("calendars on a later directory page still reserve their appointments", async (ctx) => {
  setClock(ctx, "08:00");
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  calendarDirectoryPaged = true;
  const todo = addTodo({ title: "After the second calendar appointment", day: DAY, estimateMin: 30 });
  try {
    assert.equal((await draft()).blocks[0]?.start, "09:00");
  } finally {
    calendarDirectoryPaged = false;
    removeTodo(todo.id);
    forgetCreds();
  }
});

test("preview and Apply leave a future pinned block untouched", async (ctx) => {
  setClock(ctx, "08:00");
  const { addBlock } = await import("../lib/plan-store");
  const pin = addBlock(DAY, { title: "Keep this exact time", start: "08:00", length: 30, pinned: true, kind: "focus" });
  const todo = addTodo({ title: "Place after my pinned block", day: DAY, estimateMin: 30 });
  try {
    const proposal = await draft();
    assert.equal(proposal.blocks.find((b) => b.taskId === todo.id)?.start, "08:30");
    assert.equal((await apply(proposal)).status, 200);
    const stored = readPlan(DAY)?.blocks.find((b) => b.id === pin.id);
    assert.equal(stored?.status, "planned");
    assert.equal(stored?.pinned, true);
    assert.equal(stored?.start, "08:00");
  } finally {
    removeTodo(todo.id);
    restorePlan(DAY, null);
  }
});

test("Fit with a verified full calendar clears stale reservations, not tasks or pins", async (ctx) => {
  setClock(ctx, "08:00");
  const { POST: FIT } = await import("../app/api/plan/fit/route");
  const { addBlock } = await import("../lib/plan-store");
  const { listTodos } = await import("../lib/todos");
  const todo = addTodo({ title: "Keep this task open", day: DAY, estimateMin: 30 });
  savePlan(DAY, [{ blockId: "stale-open", title: todo.title, taskId: todo.id, kind: "task", start: "09:00", end: "09:30" }]);
  addBlock(DAY, { title: "Keep my pinned time", start: "10:00", length: 30, pinned: true, kind: "focus" });
  saveCreds({ client_id: "test", client_secret: "test", refresh_token: "test" });
  events = [calendarEvent("entire working day", `${DAY}T08:00:00Z`, `${DAY}T12:00:00Z`)];
  const req = () => new Request("http://fixture.test/api/plan/fit", { method: "POST", body: "{}" });
  try {
    calendarError = true;
    assert.equal((await FIT(req())).status, 503);
    assert.ok(readPlan(DAY)?.blocks.some((b) => b.id === "stale-open"));
    calendarError = false;
    const response = await FIT(req());
    assert.equal(response.status, 200);
    assert.match((await response.json()).summary, /cleared.*kept.*tasks/i);
    assert.ok(!readPlan(DAY)?.blocks.some((b) => b.id === "stale-open"));
    assert.ok(readPlan(DAY)?.blocks.some((b) => b.pinned && b.status === "planned"));
    assert.ok(listTodos().some((t) => t.id === todo.id && !t.done));
  } finally {
    calendarError = false;
    events = [];
    forgetCreds();
    removeTodo(todo.id);
    restorePlan(DAY, null);
  }
});
