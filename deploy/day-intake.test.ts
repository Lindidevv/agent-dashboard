import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "day-intake-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "vault");
process.env.DASHBOARD_TZ = "Europe/Belgrade";
process.env.PLAN_DAY_START = "08:00";
process.env.PLAN_DAY_END = "23:00";
process.env.SOL_ENABLED = "0";
process.env.GROQ_API_KEY = "fixture-testing";

const { POST } = await import("../app/api/plan/intake/route");
const { POST: transcribe } = await import("../app/api/transcribe/route");
const { saveCreds, forgetCreds } = await import("../lib/calendar");
const { readPlan } = await import("../lib/plan-store");
const { listTodos } = await import("../lib/todos");
const { dayClauses, localDayItem, scheduleDayItems } = await import("../lib/day-intake");

const day = "2026-12-07", note = "07:30 breakfast; Study databases from 09:30 to 11:30; send the proposal by 16:00; Finish the trailer for 90 minutes";
let readFails = false, writeFails = false, eventStart = "2026-12-07T12:00:00+01:00";
let syntheticTranscript = "";
const writes: Record<string, any>[] = [];
const mirrored = new Map<string, Record<string, any>>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === "api.groq.com") {
    if (url.pathname.endsWith("/transcriptions")) return Response.json({ text: syntheticTranscript, segments: [{ start: 0, end: 20, text: syntheticTranscript, avg_logprob: -0.1, no_speech_prob: 0.01 }] });
    return Response.json({}, { status: 429 });
  }
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "stub", expires_in: 3600 });
  assert.equal(url.hostname, "www.googleapis.com");
  if (url.pathname.endsWith("/users/me/settings/timezone")) return Response.json({ value: "Europe/Belgrade" });
  if (url.pathname.endsWith("/users/me/calendarList")) return readFails ? Response.json({}, { status: 503 }) : Response.json({ items: [{ id: "primary", primary: true }] });
  const method = init?.method ?? "GET";
  if (method !== "GET") {
    if (writeFails) return Response.json({ error: { message: "fixture temporary calendar error" } }, { status: 503 });
    assert.notEqual(method, "DELETE");
    const event = JSON.parse(String(init?.body));
    writes.push(event);
    const key = event.extendedProperties.private.blockId;
    mirrored.set(key, { id: key, ...event });
    return Response.json({ id: key });
  }
  if (url.searchParams.has("privateExtendedProperty")) return Response.json({ items: [...mirrored.values()] });
  return Response.json({ items: [{ id: "existing-lecture", summary: "Lecture", start: { dateTime: eventStart }, end: { dateTime: "2026-12-07T13:30:00+01:00" } }] });
}) as typeof fetch;

const request = (body: Record<string, unknown>) => POST(new Request("http://fixture.test/api/plan/intake", { method: "POST", body: JSON.stringify(body) }));
const preview = async (body: string) => {
  const r = await request({ note: body });
  assert.equal(r.status, 200);
  return r.json() as Promise<{ draftId: string; items: {title:string;start?:string}[]; blocks: {index:number;start:string;end:string}[]; left: Record<number,string>; unresolved:string[] }>;
};

test.after(() => { globalThis.fetch = realFetch; forgetCreds(); fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });

test("literal English and Albanian ranges, clear deadlines, and invalid clocks", () => {
  assert.deepEqual(dayClauses(note).map((line) => localDayItem(line)).map((x) => [x?.title, x?.start, x?.minutes, x?.deadline]), [
    ["breakfast", "07:30", 45, undefined], ["Study databases", "09:30", 120, undefined],
    ["send the proposal", undefined, 30, "16:00"], ["Finish the trailer", undefined, 90, undefined],
  ]);
  assert.equal(localDayItem("Puno prej 14:05 deri në 15:35")?.minutes, 90);
  assert.equal(localDayItem("Kam me përgatit projektin për dy orë")?.minutes, 120);
  assert.equal(localDayItem("Write for half an hour")?.minutes, 30);
  assert.equal(localDayItem("Lexo kapitujt 1-3")?.start, undefined);
  assert.equal(localDayItem("Catch the bus at 9:89"), undefined);
  assert.equal(localDayItem("Call Arben tomorrow at 12:00"), undefined);
  assert.equal(localDayItem("Call Arben at 6")?.uncertain, true);
  assert.equal(localDayItem("Don't call Arben at 18:00"), undefined);
});

test("flexible task splits around commitments, does not overlap or pass deadline", () => {
  const item = localDayItem("Work on the pitch for 80 minutes by 10:00")!;
  const r = scheduleDayItems([item], { now: 480, workStart: 480, workEnd: 660, busy: [{start: 520, end: 550}] });
  assert.deepEqual(r.blocks.map(({start,end}) => [start,end]), [["08:00","08:40"],["09:10","09:50"]]);
});

test("typed preview is read-only; apply stores tasks, exact pinned blocks, and Google mirrors once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  saveCreds({ client_id: "fixture", client_secret: "fixture", refresh_token: "fixture" });
  const draft = await preview(note);
  assert.equal(draft.items.length, 4);
  assert.equal(listTodos().length, 0);
  assert.equal(writes.length, 0);
  const first = await request({ draftId: draft.draftId });
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.deepEqual([saved.tasks, saved.newTasks, saved.blocks, saved.calendar], [3, 3, 4, "synced"]);
  assert.equal(writes.length, 4);
  const block = readPlan(day)?.blocks.find((x) => x.title === "Study databases");
  assert.equal(block?.pinned, true);
  assert.equal(block?.kind, "focus");
  assert.equal(writes.find((e) => e.summary === "Study databases")?.extendedProperties.private.taskId, block?.taskId);
  assert.ok(listTodos().some((x) => x.id === block?.taskId));
  assert.ok(!listTodos().some((x) => x.title === "breakfast"));
  assert.deepEqual(await (await request({ draftId: draft.draftId })).json(), saved);
  assert.equal(writes.length, 4);
});

test("transcription uses the same intake and keeps a conflicted task unscheduled", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  syntheticTranscript = "Prepare client pitch from 12:00 to 13:00; Write release notes for 30 minutes";
  const form = new FormData();
  form.append("mode", "say");
  form.append("audio", new Blob([Buffer.alloc(160_000, 11)], { type: "audio/mp4" }), "phone.m4a");
  const spoken = await transcribe(new Request("http://fixture.test/api/transcribe", { method: "POST", body: form }));
  assert.equal(spoken.status, 200);
  const draft = await preview((await spoken.json()).text);
  assert.match(draft.left[0], /overlaps/);
  assert.equal(draft.blocks.length, 1);
  assert.equal((await (await request({ draftId: draft.draftId })).json()).newTasks, 2);
  assert.ok(listTodos().some((x) => x.title === "Prepare client pitch"));
  assert.ok(!readPlan(day)?.blocks.some((x) => x.title === "Prepare client pitch"));
});

test("calendar changes invalidate the preview, with no task or event side effect", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  const draft = await preview("Review presentation from 11:30 to 12:00");
  assert.equal(draft.blocks.length, 1);
  eventStart = "2026-12-07T11:45:00+01:00";
  try {
    const result = await request({ draftId: draft.draftId });
    assert.equal(result.status, 409);
    assert.ok(!listTodos().some((x) => x.title === "Review presentation"));
  } finally { eventStart = "2026-12-07T12:00:00+01:00"; }
});

test("Google errors retain the local save; retry synchronizes without duplicating tasks", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  const draft = await preview("Fix the dashboard from 17:10 to 18:10");
  writeFails = true;
  try {
    const receipt = await (await request({ draftId: draft.draftId })).json();
    assert.equal(receipt.calendar, "pending");
    assert.equal(receipt.newTasks, 1);
  } finally { writeFails = false; }
  const retry = await (await request({ draftId: draft.draftId })).json();
  assert.equal(retry.calendar, "synced");
  assert.equal(listTodos().filter((x) => x.title === "Fix the dashboard").length, 1);
  assert.equal(writes.filter((x) => x.summary === "Fix the dashboard").length, 1);
});

test("calendar read failure allows tasks without guessing at free time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  readFails = true;
  try {
    const draft = await preview("Write an essay for 45 minutes");
    assert.equal(draft.blocks.length, 0);
    assert.match(draft.left[0], /could not be checked/);
    const saved = await (await request({ draftId: draft.draftId })).json();
    assert.deepEqual([saved.newTasks, saved.blocks, saved.calendar], [1, 0, "not-needed"]);
  } finally { readFails = false; }
});

test("spoken full-day narrative preserves subject, final range and ordered evening", async () => {
  const { readDayNarrative } = await import("../lib/day-intake");
  const parsed = readDayNarrative(
    "Okay, I need to wake up at 9am, and from there I need to get ready for school and eat breakfast until 10am. " +
    "From there, 10.30am till probably 1.30am to learn about the database exam. Learn from 10 to 1 " +
    "and then from 1 to 2 to travel to class by bus till 2 and from there to go to the exam so from 2 till 4pm " +
    "and when that is done to go home and chill a bit till like 5pm. From there I need to work on the clinic site to deploy it and finalize signup " +
    "and then from like 6.30pm to work on a sample repository. From there to fix the news website. " +
    "Watch some AI videos on how AI works and start a course. Journal as well at 11.30pm."
  );
  assert.equal(parsed.items.length, 12);
  assert.equal(parsed.unresolved.length, 0);
  assert.match(parsed.clarifications[0], /later time range/);
  assert.equal(parsed.items[2].title, "learn about the database exam");
  assert.equal(parsed.items[3].kind, "routine");
  assert.equal(parsed.items[4].kind, "routine");
  assert.match(parsed.items[6].quote, /finalize signup/);
  const plan = scheduleDayItems(parsed.items, { now: 180, workStart: 480, workEnd: 1380, busy: [] });
  assert.deepEqual(plan.blocks.map((x) => x.start), ["09:00", "09:15", "10:00", "13:00", "14:00", "16:00", "17:00", "18:30", "19:30", "20:30", "21:00", "23:30"]);
  assert.equal(plan.blocks.at(-1)?.end, "23:45");
});

test("redacted calendar warning, tentative times, and retry without parsing the note again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(day + "T05:00:00Z") });
  readFails = true;
  const r = await request({ note: "Write the class recap from 22:00 to 22:20" });
  const body = await r.json();
  assert.equal(body.calendarVerified, false);
  assert.match(body.calendarIssue, /calendar/i);
  assert.equal(body.blocks.length, 0);
  assert.equal(body.tentative[0].start, "22:00");
  assert.ok(!listTodos().some((x) => x.title === "Write the class recap"));
  readFails = false;
  const retry = await request({ draftId: body.draftId, retryCalendar: true });
  const fresh = await retry.json();
  assert.equal(fresh.calendarVerified, true);
  assert.equal(fresh.blocks[0].start, "22:00");
  assert.deepEqual(fresh.items, body.items);
  assert.equal(fresh.tentative.length, 0);
});

test("unreliable calendar cannot be overridden by a guessed availability response", async () => {
  const { calendarIntakeIssue } = await import("../lib/day-intake-server");
  assert.match(calendarIntakeIssue(new Error("A connected calendar link could not be verified.")), /linked calendar feed/);
  const issue = calendarIntakeIssue(new Error("Google sign-in expired (side-channel credential text)."));
  assert.match(issue, /sign-in has expired/);
  assert.doesNotMatch(issue, /credential text/);
});
