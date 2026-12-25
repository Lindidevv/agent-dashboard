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
let groqChatOverride: ((body: unknown) => unknown) | undefined;
let eventsOverride: unknown[] | undefined;
let ticktickFails = false;
const ticktickRemote: Record<string, any> = {};
let ticktickCreates = 0;
const writes: Record<string, any>[] = [];
const mirrored = new Map<string, Record<string, any>>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === "api.groq.com") {
    if (url.pathname.endsWith("/transcriptions")) return Response.json({ text: syntheticTranscript, segments: [{ start: 0, end: 20, text: syntheticTranscript, avg_logprob: -0.1, no_speech_prob: 0.01 }] });
    if (groqChatOverride && url.pathname.endsWith("/chat/completions")) {
      const content = JSON.stringify(groqChatOverride(JSON.parse(String(init?.body ?? "{}"))));
      return Response.json({ choices: [{ message: { content } }] });
    }
    return Response.json({}, { status: 429 });
  }
  if (url.hostname === "api.ticktick.com") {
    if (ticktickFails) return Response.json({}, { status: 503 });
    const u = url.pathname.split("/open/v1")[1];
    if (u === "/project") return Response.json([]);
    if (u === "/task/filter" || u?.endsWith("/data")) {
      const open = Object.values(ticktickRemote).filter((r) => r.status !== 2);
      return Response.json(u === "/task/filter" ? open : { tasks: open });
    }
    if (u === "/task" || u?.startsWith("/task/")) {
      const b = JSON.parse(String(init?.body));
      const id = b.id ?? `tt-${++ticktickCreates}`;
      ticktickRemote[id] = { ...ticktickRemote[id], ...b, id, projectId: "inbox-intake", status: b.status ?? 0 };
      return Response.json(ticktickRemote[id]);
    }
    const id = u?.split("/task/")[1];
    if (init?.method === "DELETE") { delete ticktickRemote[id!]; return Response.json(null); }
    return ticktickRemote[id!] ? Response.json(ticktickRemote[id!]) : Response.json({}, { status: 404 });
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
  if (url.searchParams.has("privateExtendedProperty")) return Response.json({ items: [...mirrored.values()].filter((e) => url.searchParams.get("privateExtendedProperty")?.endsWith(e.start.dateTime.slice(0, 10))) });
  return Response.json({ items: eventsOverride ?? [{ id: "existing-lecture", summary: "Lecture", start: { dateTime: eventStart }, end: { dateTime: "2026-12-07T13:30:00+01:00" } }] });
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
  assert.equal(localDayItem("Study algorithms from 8:30 to 12am")?.uncertain, true);
  assert.equal(localDayItem("Study algorithms from 8:30pm to 12am")?.start, "20:30");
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

test("long phone dictation makes exam-ready tasks and mirrors only blocks that fit", async (t) => {
  const date = "2026-12-02";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T01:32:00Z") });
  saveCreds({ client_id: "fixture", client_secret: "fixture", refresh_token: "fixture" });
  eventsOverride = [
    ["Sistemet e Bazës së të Dhënave (Ligjeratë)", "11:00", "12:30"],
    ["Other class", "14:30", "16:00"],
    ["Other seminar", "16:10", "17:40"],
    ["Journal", "23:45", "23:59"],
  ].map(([summary, start, end], i) => ({ id: `class-${i}`, summary, start: { dateTime: `${date}T${start}:00+01:00` }, end: { dateTime: `${date}T${end}:00+01:00` } }));
  const source = "I need to wake up at 8am, get something to eat and be ready for the day. " +
    "I learned the two lectures before, the two lectures that I have left on the algorithms are for an exam on Wednesday. " +
    "I need to go to a lecture of databases from 11am to 1230pm. " +
    "I need to go with my friends to go eat something and also to go to the office to get registered for work and travel and if I have time as well no nevermind scratch that " +
    "and then when I done probably about like 2 to go to the library and learn algorithms from start to finish so from 3pm or 4pmish to 7pm " +
    "and from there to go home, chill a bit and eat until 8, 8.30 and from 8.30 to 12am so to the end of the day to learn algorithms and revise everything. " +
    "I have a list of all the questions and the actual exercises to practice. That's the end of the day.";
  try {
    // Existing Wake up is already synced. Applying the reviewed plan must not duplicate it.
    const prior = await preview("Wake up at 08:00");
    const priorReceipt = await (await request({ draftId: prior.draftId })).json(); assert.equal(priorReceipt.calendar, "synced", JSON.stringify(priorReceipt));
    const before = writes.length;
    const draft = await preview(source);
    const blocksFor = (title: string) => draft.blocks.filter((b) => draft.items[b.index].title === title).map((b) => [b.start, b.end]);
    assert.match(draft.left[draft.items.findIndex((i) => i.title === "Database lecture")], /Already/);
    assert.deepEqual(blocksFor("Study remaining algorithms theory lectures"), [["08:45", "10:15"]]);
    assert.deepEqual(blocksFor("Lunch with friends"), [["12:30", "13:15"]]);
    assert.deepEqual(blocksFor("Register for Work and Travel"), [["13:15", "14:00"]]);
    assert.deepEqual(blocksFor("Study algorithms at the library"), [["17:40", "19:00"]]);
    assert.deepEqual(blocksFor("Review algorithms and practice exam questions"), [["20:30", "22:00"], ["22:10", "23:40"]]);
    assert.equal(writes.length, before);
    const receipt = await (await request({ draftId: draft.draftId })).json();
    assert.equal(receipt.calendar, "synced");
    assert.equal(receipt.newTasks, 4);
    const saved = listTodos().filter((item) => item.day === date);
    assert.deepEqual(saved.map(({ priority, estimateMin }) => [priority, estimateMin]), [[3, 90], [2, 45], [3, 180], [3, 210]]);
    assert.match(saved.find((i) => i.title.startsWith("Review algorithms"))!.notes!, /question list/);
    assert.ok(!writes.slice(before).some((e) => /wake up|database lecture/i.test(e.summary)));
    assert.ok(writes.slice(before).some((e) => e.start.dateTime === `${date}T17:40:00` && e.extendedProperties.private.taskId));
    assert.deepEqual(await (await request({ draftId: draft.draftId })).json(), receipt);
    assert.equal(writes.length - before, draft.blocks.length);
  } finally { eventsOverride = undefined; }
});

test("spoken intervals keep both exact times and concise bilingual action titles", async () => {
  const { readDayNarrative } = await import("../lib/day-intake");
  const parsed = readDayNarrative(
    "From nine thirty AM to eleven fifteen AM prepare the proposal because I want it ready for the client. " +
    "Prej orës 14.05 deri në orën 15.42 përgatit projektin e databazave. " +
    "From 16:13 to 17:02 study algorithms from 17:19 to 18:06 attend class. " +
    "From 20:00 to 21:30 end of the day; from 21:30 to 22:00 finish; at 22:15 Journal"
  );
  assert.deepEqual(parsed.items.map((i) => [i.title, i.start, i.exactEnd]), [
    ["prepare the proposal", "09:30", "11:15"], ["përgatit projektin e databazave", "14:05", "15:42"],
    ["study algorithms", "16:13", "17:02"], ["attend class", "17:19", "18:06"], ["Journal", "22:15", undefined],
  ]);
  assert.match(parsed.items[0].quote, /client/);
  assert.equal(parsed.unresolved.length, 2);
  const long = readDayNarrative("From 04:00 to 15:00 build prototype").items;
  assert.deepEqual(scheduleDayItems(long, { now: 0, workStart: 480, workEnd: 1380, busy: [] }).blocks, [{ index: 0, start: "04:00", end: "15:00" }]);
});

test("review edits control each Google event, reject overlaps before any writes, and allow omitting a block", async (t) => {
  const date = "2026-12-09";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T05:00:00Z") });
  eventsOverride = [{ id: "real-meeting", summary: "Existing meeting",
    start: { dateTime: date + "T14:00:00+01:00" }, end: { dateTime: date + "T15:00:00+01:00" } }];
  try {
    const draft = await (await request({ note: "From 13:15 to 13:56 revise graph algorithms; from 15:15 to 16:30 write the specification; from 23:13 to midnight Journal" })).json();
    assert.deepEqual(draft.review.slice(0, 2).map((r: {start:string;end:string}) => [r.start, r.end]), [["13:15","13:56"],["15:15","16:30"]]);
    const before = writes.length;
    assert.equal((await request({ draftId: draft.draftId, reviews: [{...draft.review[0], end:"14:30"}] })).status, 409);
    assert.equal((await request({ draftId: draft.draftId, reviews: [{...draft.review[0], id:"p999"}] })).status, 409);
    assert.equal(writes.length, before);
    assert.equal(listTodos().filter((x) => x.day === date).length, 0);
    const edited = {...draft.review[0], title:"Graph algorithms exam prep", start:"13:09", end:"13:47"};
    const saved = await request({ draftId: draft.draftId, reviews: [edited] });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).blocks, 1);
    assert.equal(writes.length - before, 1);
    assert.equal(writes.at(-1)?.summary, edited.title);
    assert.equal(writes.at(-1)?.start.dateTime, date + "T13:09:00");
    assert.equal(writes.at(-1)?.end.dateTime, date + "T13:47:00");
    assert.ok(readPlan(date)?.blocks.find((b) => b.title === edited.title)?.pinned);
    assert.equal((await request({ draftId: draft.draftId, reviews: [edited] })).status, 200);
    assert.equal(writes.length - before, 1);
  } finally { eventsOverride = undefined; }
});

test("review can resolve a conflicted interval and mirror an exact midnight end", async (t) => {
  const date = "2026-12-10";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T11:00:39Z") });
  eventsOverride = [{ id: "started-lunch", summary: "Lunch",
    start: { dateTime: date + "T12:00:00+01:00" }, end: { dateTime: date + "T12:30:00+01:00" } }];
  try {
    const draft = await (await request({ note: "Lunch from 12:15 to 12:45; From 11:13pm to 12am Journal" })).json();
    const lunch = draft.review.find((r: {title:string}) => r.title === "Lunch");
    const journal = draft.review.find((r: {title:string}) => r.title === "Journal");
    assert.deepEqual([lunch.include,lunch.start,lunch.end], [false,"12:15","12:45"]);
    assert.deepEqual([journal.start,journal.end], ["23:13","00:00"]);
    const saved = await request({draftId:draft.draftId,reviews:[{...lunch,start:"12:30",end:"13:00"},journal]});
    assert.equal(saved.status, 200);
    assert.deepEqual([(await saved.json()).blocks,writes.at(-1)?.end.dateTime], [2, "2026-12-11T00:00:00"]);
  } finally { eventsOverride = undefined; }
});

test("context cannot move a stated interval; negated actions and ambiguous word clocks never book", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-11T04:00:00Z") });
  eventsOverride = [];
  t.after(() => { eventsOverride = undefined; });
  const original = writes.length;
  const draft = await (await request({ note: [
    "From 09:35 to 10:20 prepare the proposal because the client reviews it in the evening",
    "From 10:25 to 11:10 evening briefing",
    "Prej orës 14.05 deri në orën 15.42 mos dërgo emailin",
    "From 14:00 to 15:00 I will not attend class",
    "From two thirty to three forty five prepare the outline",
  ].join("; ") })).json();
  assert.deepEqual(draft.blocks.map(({ start, end }: {start:string;end:string}) => [start, end]), [["09:35", "10:20"], ["10:25", "11:10"]]);
  assert.equal(draft.items.length, 3);
  assert.equal(draft.unresolved.length, 2);
  const uncertain = draft.review.find((r: { title:string }) => r.title === "prepare the outline");
  assert.deepEqual([uncertain.include, uncertain.start, uncertain.end], [false, "", ""]);
  assert.match(draft.items[uncertain.index].quote, /two thirty/);
  assert.equal(writes.length, original);
});

test("an attached daypart disambiguates shorthand without rewriting explicit clocks", () => {
  for (const [phrase, start, end] of [
    ["From 3 to 5 in the afternoon, study algorithms", "15:00", "17:00"],
    ["From 09:35 to 10:20pm prepare the presentation", "09:35", "22:20"],
  ]) {
    const item = localDayItem(phrase);
    assert.deepEqual([item?.start, item?.exactEnd], [start,end]);
  }
  assert.equal(localDayItem("From 09:35 to 10:20 in the evening, prepare the proposal")?.uncertain, true);
});

test("dictated back-to-back blocks save around free markers, but a real busy overlap names the event", async (t) => {
  const date = "2026-12-16";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T14:00:00Z") });
  const event = (id: string, summary: string, start: string, end: string, transparency?: string) => ({
    id, summary, transparency,
    start: { dateTime: date + "T" + start + "+01:00" },
    end: { dateTime: date + "T" + end + "+01:00" },
  });
  eventsOverride = [
    event("free", "Optional reminder", "16:15:00", "16:55:00", "transparent"),
    event("zero", "Timestamp marker", "16:35:10", "16:35:10"),
    event("busy", "Class", "17:00:00", "18:00:00"),
  ];
  t.after(() => { eventsOverride = undefined; });
  syntheticTranscript = "From 16:00 to 16:30 review graph algorithms; from 16:30 to 17:00 write the specification";
  const data = new FormData();
  data.append("mode", "say");
  data.append("audio", new Blob([Buffer.alloc(160_000, 11)], { type: "audio/mp4" }), "phone.m4a");
  const spoken = await transcribe(new Request("http://fixture.test/api/transcribe", { method: "POST", body: data }));
  assert.equal(spoken.status, 200);
  const draft = await (await request({ note: (await spoken.json()).text })).json();
  assert.deepEqual(draft.review.map((r: any) => [r.start, r.end, r.include]), [["16:00", "16:30", true], ["16:30", "17:00", true]]);
  const before = writes.length;
  const refused = await request({ draftId: draft.draftId, reviews: [draft.review[0], { ...draft.review[1], end: "17:01" }] });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /Class.*17:00.*18:00/);
  assert.equal(writes.length, before);
  const saved = await request({ draftId: draft.draftId, reviews: draft.review });
  assert.equal(saved.status, 200);
  assert.deepEqual(readPlan(date)?.blocks.map((b) => [b.start, b.end]), [["16:00", "16:30"], ["16:30", "17:00"]]);
  assert.equal((await saved.json()).calendar, "synced");
  assert.deepEqual(writes.slice(before).map((e) => [e.start.dateTime, e.end.dateTime]), [
    [date + "T16:00:00", date + "T16:30:00"], [date + "T16:30:00", date + "T17:00:00"],
  ]);
  const retry = await (await request({ note: syntheticTranscript })).json();
  assert.deepEqual(Object.values(retry.left), ["Already on your calendar or plan", "Already on your calendar or plan"]);
  assert.equal(retry.review.length, 0);
});

test("natural spoken durations, everyday verbs, spoken clock idioms, and don't-forget reminders parse accurately", () => {
  assert.equal(localDayItem("Debug the TickTick sync for an hour")?.minutes, 60);
  assert.equal(localDayItem("Clean my desk for 30 mins")?.minutes, 30);
  assert.equal(localDayItem("Code the planner page for 1.5 hours")?.minutes, 90);
  assert.equal(localDayItem("Test the calendar webhook for a half hour")?.minutes, 30);

  const remindEn = localDayItem("Don't forget to submit the database assignment by 18:00");
  assert.equal(remindEn?.title, "submit the database assignment");
  assert.equal(remindEn?.deadline, "18:00");
  assert.equal(remindEn?.kind, "task");

  const remindSq = localDayItem("Mos harro me dorëzu detyrën e rrjetave");
  assert.equal(remindSq?.kind, "task");
  assert.match(remindSq?.title ?? "", /dorëzu detyrën e rrjetave/i);

  // Real negations must still be dropped.
  assert.equal(localDayItem("Don't submit the database assignment by 18:00"), undefined);
  assert.equal(localDayItem("Mos dorëzo detyrën e rrjetave"), undefined);

  // Spoken clock idioms
  assert.equal(localDayItem("Study networking at half past 2pm")?.start, "14:30");
  assert.equal(localDayItem("Review slides at quarter past 10am")?.start, "10:15");
  assert.equal(localDayItem("Call mentor at quarter to 5pm")?.start, "16:45");
  assert.equal(localDayItem("Review notes at quarter to 12pm")?.start, "11:45");
  assert.equal(localDayItem("Finish reading at quarter to 12am")?.start, "23:45");
  assert.equal(localDayItem("Study algorithms at half past 14")?.start, "14:30");

  // Single-letter h/m units must never corrupt normal titles ("a H.264", "a M2 chip"),
  // and 2-letter verbs must not match prose words ("Done with everything", "Economics").
  const h264 = localDayItem("Fix a H.264 decoder bug");
  assert.equal(h264?.title, "Fix a H.264 decoder bug");
  assert.equal(h264?.minutes, 60);
  const m2 = localDayItem("Test a M2 chip benchmark");
  assert.equal(m2?.title, "Test a M2 chip benchmark");
  assert.equal(localDayItem("Done with everything for now"), undefined);
  assert.equal(localDayItem("Does anyone know what happened"), undefined);
});

test("LLM fallback grounds concise titles against filler-heavy speech, rejects hallucinations, and keeps transcript order", async (t) => {
  const { extractDayItems } = await import("../lib/day-intake-server");
  groqChatOverride = () => ({
    items: [
      { index: 0, title: "Organize lecture slides", kind: "task", minutes: 45 },
      { index: 1, title: "Install application tomorrow", kind: "task", minutes: 30 },
    ],
  });
  t.after(() => { groqChatOverride = undefined; });
  const result = await extractDayItems(
    "From 09:00 to 10:00 study algorithms. I really ought to, um, organize all of my lecture slides. I had a chat about it. From 14:00 to 15:00 review databases.",
    "2026-12-16",
  );
  assert.deepEqual(result.items.map((i) => i.title), [
    "study algorithms",
    "Organize lecture slides",
    "review databases",
  ]);
  assert.equal(result.items[1].minutes, 45);
});

test("Whisper vocabulary includes TickTick and Google Calendar for consistent transcription", async () => {
  const { sayVocabulary } = await import("../lib/say");
  const vocab = sayVocabulary();
  assert.match(vocab, /\bTickTick\b/);
  assert.match(vocab, /\bGoogle Calendar\b/);
});

test("confirming a reviewed daily plan keeps edited titles consistent across Calendar and TickTick and retries TickTick cleanly", async (t) => {
  const date = "2026-12-18";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T08:00:00Z") });
  eventsOverride = [];
  const ttFile = path.join(process.env.DATA_DIR!, "ticktick.json");
  fs.writeFileSync(ttFile, JSON.stringify({ client_id: "fixture", client_secret: "fixture", access_token: "fixture" }));
  t.after(() => {
    eventsOverride = undefined;
    ticktickFails = false;
    fs.rmSync(ttFile, { force: true });
  });

  const draft = await (await request({
    note: "From 10:00 to 11:00 fix TikTok sync; from 11:30 to 12:30 write networking notes",
  })).json();
  assert.equal(draft.ticktickConnected, true);

  // User fixes misheard "TikTok" -> "TickTick" and excludes the second task from TickTick/Calendar.
  const fixedTitle = "Fix TickTick sync";
  const firstBlock = { ...draft.review[0], title: fixedTitle };
  ticktickFails = true;
  const firstSave = await request({
    draftId: draft.draftId,
    reviews: [firstBlock],
    tasks: [
      { index: 0, title: fixedTitle, include: true, priority: 3 },
      { index: 1, include: false },
    ],
  });
  assert.equal(firstSave.status, 200);
  const firstReceipt = await firstSave.json();
  assert.equal(firstReceipt.calendar, "synced");
  assert.equal(firstReceipt.ticktick, "pending");
  assert.equal(firstReceipt.tasks, 1);
  assert.equal(firstReceipt.blocks, 1);

  const savedTodos = listTodos().filter((x) => x.day === date);
  assert.deepEqual(savedTodos.map((x) => [x.title, x.priority]), [[fixedTitle, 3]]);
  assert.equal(readPlan(date)?.blocks.at(-1)?.title, fixedTitle);

  // Retry the same draftId once TickTick recovers: syncs TickTick without duplicating local tasks or Google events.
  const writesBeforeRetry = writes.length;
  ticktickFails = false;
  const retrySave = await request({ draftId: draft.draftId, reviews: [firstBlock] });
  assert.equal(retrySave.status, 200);
  const retryReceipt = await retrySave.json();
  assert.equal(retryReceipt.calendar, "synced");
  assert.equal(retryReceipt.ticktick, "synced");
  assert.equal(writes.length, writesBeforeRetry);
  assert.equal(listTodos().filter((x) => x.day === date).length, 1);
  const syncedRemote = Object.values(ticktickRemote).find((r) => r.title === fixedTitle);
  assert.ok(syncedRemote, "edited title must exist in TickTick");
  assert.equal(syncedRemote.priority, 5);
  assert.match(syncedRemote.content, /10:00–11:00/);
});

test("intake rejects blocks for excluded tasks and never reports TickTick synced while rate-limited", async (t) => {
  const date = "2026-12-19";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T08:00:00Z") });
  eventsOverride = [];
  const ttFile = path.join(process.env.DATA_DIR!, "ticktick.json");
  const syncFile = path.join(process.env.DATA_DIR!, "task-sync.json");
  fs.writeFileSync(ttFile, JSON.stringify({ client_id: "fixture", client_secret: "fixture", access_token: "fixture" }));
  t.after(() => {
    eventsOverride = undefined;
    fs.rmSync(ttFile, { force: true });
    fs.rmSync(syncFile, { force: true });
  });

  const draft = await (await request({
    note: "From 10:00 to 10:45 polish the README",
  })).json();

  // Including a block whose task was explicitly excluded must be rejected cleanly (no silent Todo resurrection).
  const bad = await request({
    draftId: draft.draftId,
    reviews: [draft.review[0]],
    tasks: [{ index: 0, include: false }],
  });
  assert.equal(bad.status, 409);
  assert.equal(listTodos().filter((x) => x.day === date).length, 0);

  // Pre-existing TickTick rate limit (error keyed under an unrelated task) must keep receipt.ticktick = "pending".
  fs.writeFileSync(syncFile, JSON.stringify({
    retryAt: Date.now() + 60_000,
    errors: { "t-other": "TickTick is rate limiting requests." },
    tasks: {},
  }));
  const saved = await request({
    draftId: draft.draftId,
    reviews: [draft.review[0]],
    tasks: [{ index: 0, include: true, title: "Polish the README" }],
  });
  assert.equal(saved.status, 200);
  const receipt = await saved.json();
  assert.equal(receipt.calendar, "synced");
  assert.equal(receipt.ticktick, "pending");
  assert.match(receipt.ticktickError ?? "", /rate limit|sync/i);
});

test("intake auto-matches items to open goals and persists goalId onto both saved todos and plan blocks", async (t) => {
  const date = "2026-12-20";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date + "T08:00:00Z") });
  eventsOverride = [];
  const { writeGoals } = await import("../lib/goals");
  const { writeVision } = await import("../lib/vision");
  writeGoals([
    { id: "goal-algorithms", horizon: "now", title: "Master algorithms exam", next: "Practice graph trees", why: "CS degree", weeklyMin: 240, done: false },
    { id: "goal-383", horizon: "short", title: "Ship 383 subscriber funnel", next: "Write landing copy", why: "Revenue", weeklyMin: 300, done: false },
  ]);
  writeVision([
    { id: "v-383", title: "Kosovo newsroom growth", why: "Independent media", color: "mint", goalId: "goal-383", completed: [] },
  ]);
  t.after(() => {
    eventsOverride = undefined;
    writeGoals([]);
    writeVision([]);
  });

  const draft = await (await request({
    note: "From 10:00 to 11:00 study algorithms trees; from 11:30 to 12:30 write Kosovo newsroom copy; buy groceries for 30 min",
  })).json();
  assert.deepEqual(draft.goalIds, ["goal-algorithms", "goal-383", null]);
  assert.equal(draft.goals.length, 2);

  // Reject bogus goalId cleanly
  const badGoal = await request({
    draftId: draft.draftId,
    reviews: draft.review,
    tasks: [{ index: 0, include: true, goalId: "goal-nonexistent" }],
  });
  assert.equal(badGoal.status, 400);

  // Confirm: keep item 0 linked to goal-algorithms, unlink item 1 (goalId: null), leave item 2 unlinked
  const saved = await request({
    draftId: draft.draftId,
    reviews: draft.review.filter((r: any) => r.index !== 2),
    tasks: [
      { index: 0, include: true, goalId: "goal-algorithms" },
      { index: 1, include: true, goalId: null },
      { index: 2, include: false },
    ],
  });
  assert.equal(saved.status, 200);
  const receipt = await saved.json();
  assert.equal(receipt.linkedGoals, 1);

  const dayTodos = listTodos().filter((x) => x.day === date);
  const algoTodo = dayTodos.find((x) => /algorithms/i.test(x.title));
  const copyTodo = dayTodos.find((x) => /newsroom/i.test(x.title));
  assert.equal(algoTodo?.goalId, "goal-algorithms");
  assert.equal(copyTodo?.goalId, undefined);

  const dayBlocks = readPlan(date)?.blocks ?? [];
  const algoBlock = dayBlocks.find((b) => /algorithms/i.test(b.title));
  const copyBlock = dayBlocks.find((b) => /newsroom/i.test(b.title));
  assert.equal(algoBlock?.goalId, "goal-algorithms");
  assert.equal(copyBlock?.goalId, undefined);

  // Relinking and unlinking an existing task must update BOTH Todo and PlanBlock cleanly,
  // completed goals are rejected, and routine items stay unlinked.
  writeGoals([
    { id: "goal-algorithms", horizon: "now", title: "Master algorithms exam", next: "Practice graph trees", why: "CS degree", weeklyMin: 240, done: false },
    { id: "goal-383", horizon: "short", title: "Ship 383 subscriber funnel", next: "Write landing copy", why: "Revenue", weeklyMin: 300, done: false },
    { id: "goal-finished", horizon: "now", title: "Finished goal", next: "", why: "", done: true },
  ]);
  const secondDraft = await (await request({
    note: "From 14:00 to 15:00 study algorithms trees; lunch with algorithms club from 13:00 to 13:30",
  })).json();
  assert.equal(secondDraft.goalIds[0], "goal-algorithms");
  assert.equal(secondDraft.goalIds[1], null, "routine items must not be auto-linked to goals");

  const finishedErr = await request({
    draftId: secondDraft.draftId,
    reviews: [secondDraft.review[0]],
    tasks: [{ index: 0, include: true, goalId: "goal-finished" }],
  });
  assert.equal(finishedErr.status, 400);

  const unlinked = await request({
    draftId: secondDraft.draftId,
    reviews: [secondDraft.review[0]],
    tasks: [{ index: 0, include: true, goalId: null }],
  });
  assert.equal(unlinked.status, 200);
  const unlinkedReceipt = await unlinked.json();
  assert.equal(unlinkedReceipt.linkedGoals, 0);
  assert.equal(listTodos().find((x) => x.day === date && /algorithms/i.test(x.title))?.goalId, undefined);
  assert.equal(readPlan(date)?.blocks.find((b) => b.start === "14:00")?.goalId, undefined);
});
