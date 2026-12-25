import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vision-"));
process.env.DATA_DIR = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { runAs, userTenant } = await import("../lib/tenant");
const { GET, POST } = await import("../app/api/vision/route");
const url = "http://localhost/api/vision";
const get = async () => (await GET(new Request(url))).json();
const post = (data: unknown) => POST(new Request(url, { method: "POST", body: JSON.stringify(data) }));
const card = { action: "save", title: "Sketch for ten minutes", why: "Build a portfolio", color: "sky" };
const ana = userTenant({ id: "ana", name: "Ana", tz: "Asia/Tokyo" });

test("a saved vision is private even if a second account sends the same id", async () => {
  const { items } = await (await post(card)).json();
  assert.equal(items[0].title, card.title);
  assert.equal(items[0].reminder, undefined);
  await runAs(ana, async () => {
    assert.deepEqual((await get()).items, []);
    assert.equal((await post({ ...card, id: items[0].id, title: "Overwrite" })).status, 404);
  });
  assert.deepEqual((await get()).items, items);
});

test("checking is idempotent, survives edits and can be undone only on the local day", async () => {
  const { items, day } = await (await post(card)).json();
  const item = items.at(-1);
  const check = { action: "check", id: item.id, day, done: true };
  assert.equal((await post({ ...check, day: "2001-01-01" })).status, 409);
  await post(check);
  await post(check);
  assert.equal((await post({ ...card, id: item.id, reminder: "24:07" })).status, 400);
  await post({ ...card, id: item.id, title: "Draw today", reminder: "12:30" });
  assert.deepEqual((await get()).items.at(-1).completed, [day]);
  await post({ ...check, done: false });
  assert.deepEqual((await get()).items.at(-1).completed, []);
  await post({ action: "delete", id: item.id });
  assert.ok(!(await get()).items.some((x: { id: string }) => x.id === item.id));
});

test("daily reminder uses account time, skips completed and quiet cards, and never exposes the title on the lock screen", async () => {
  const { visionTick } = await import("../runner/vision");
  const { listNotices } = await import("../lib/notifications");
  const { dayString } = await import("../lib/calendar");
  const day = dayString(ana.tz);
  const minute = (m: number) => new Date(day + "T00:0" + m + ":00Z"); // Tokyo 09:0x
  await runAs(ana, async () => {
    await post(card);
    const { items } = await (await post({ ...card, title: "Already complete", reminder: "09:02" })).json();
    await post({ action: "check", id: items[1].id, day, done: true });
    await post({ ...card, reminder: "09:02" });
    await visionTick(minute(1));
    assert.deepEqual(listNotices(), []);
    await visionTick(minute(2));
    await visionTick(minute(2));
    assert.equal(listNotices().length, 1);
    const notice = listNotices()[0];
    assert.equal(notice.title, card.title);
    assert.equal(notice.href, "/calendar#vision");
    assert.ok(!JSON.stringify(notice.push).includes(card.title));
    await post({ ...card, id: (await get()).items[2].id, reminder: "09:03" });
    await visionTick(minute(3));
    assert.equal(listNotices().length, 1);
  });
  assert.deepEqual(listNotices(), []);
});

test("two visions at the same time share a single reminder", async () => {
  const { visionTick } = await import("../runner/vision");
  const { listNotices } = await import("../lib/notifications");
  const member = userTenant({ id: "pair", name: "Pair", tz: "UTC" });
  await runAs(member, async () => {
    const now = new Date();
    const reminder = now.toISOString().slice(11,16);
    await post({ ...card, reminder });
    await post({ ...card, title: "Walk", reminder });
    await visionTick(now);
    const notices = listNotices().filter(n=>n.priority>=2);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].title, "2 vision reminders");
  });
});

test("vision cards can link to an existing goal, clear the link, and reject unknown goal ids", async () => {
  const { writeGoals } = await import("../lib/goals");
  writeGoals([{ id: "goal-ai-engineer", horizon: "now", title: "Become an AI engineer", next: "Build eval suite", why: "Career", done: false }]);

  const bad = await post({ ...card, goalId: "goal-does-not-exist" });
  assert.equal(bad.status, 400);

  const saved = await post({ ...card, title: "AI Engineering Career", goalId: "goal-ai-engineer" });
  assert.equal(saved.status, 200);
  const { items } = await saved.json();
  const linked = items.find((x: { title: string }) => x.title === "AI Engineering Career");
  assert.equal(linked?.goalId, "goal-ai-engineer");

  // Updating another field without sending goalId preserves the existing goal link
  const edited = await post({ ...card, id: linked.id, title: "AI Engineering Career", reminder: "08:30" });
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).items.find((x: { id: string }) => x.id === linked.id)?.goalId, "goal-ai-engineer");

  // Another tenant cannot link to the owner's goal
  await runAs(ana, async () => {
    const crossTenant = await post({ ...card, title: "Cross tenant", goalId: "goal-ai-engineer" });
    assert.equal(crossTenant.status, 400);
  });

  const cleared = await post({ ...card, id: linked.id, title: "AI Engineering Career", goalId: "" });
  assert.equal(cleared.status, 200);
  const afterClear = (await cleared.json()).items.find((x: { id: string }) => x.id === linked.id);
  assert.equal(afterClear?.goalId, undefined);
});

test("vision cards support concrete target, targetDate, North Star pinning, and streak/countdown helpers", async () => {
  const { visionStreak, visionDaysLeft, visionTrail, pickNorthStar } = await import("../lib/vision-helpers");
  const { visionSummaryForContext } = await import("../lib/vision");

  // Reject invalid targetDate or overly long target
  assert.equal((await post({ ...card, title: "Bad date", targetDate: "2027-99-99" })).status, 400);
  assert.equal((await post({ ...card, title: "Too long", target: "x".repeat(141) })).status, 400);

  // Save a pinned North Star vision with target + targetDate
  const r1 = await post({
    ...card,
    title: "Become an AI Engineer",
    target: "Ship 3 production AI systems + pass 5 mock interviews",
    targetDate: "2027-06-01",
    pinned: true,
  });
  assert.equal(r1.status, 200);
  const items1 = (await r1.json()).items;
  const v1 = items1.find((x: { title: string }) => x.title === "Become an AI Engineer");
  assert.equal(v1.target, "Ship 3 production AI systems + pass 5 mock interviews");
  assert.equal(v1.targetDate, "2027-06-01");
  assert.equal(v1.pinned, true);

  // Pinning a second vision automatically unpins the first so there is one clear North Star
  const r2 = await post({ ...card, title: "Run a 10K", target: "Sub 50 minutes", targetDate: "2027-03-15", pinned: true });
  assert.equal(r2.status, 200);
  const items2 = (await r2.json()).items;
  assert.equal(items2.find((x: { id: string }) => x.id === v1.id)?.pinned, undefined);
  const v2 = items2.find((x: { title: string }) => x.title === "Run a 10K");
  assert.equal(v2.pinned, true);

  // Dedicated action: "pin" toggles North Star cleanly
  const pin1 = await post({ action: "pin", id: v1.id, pinned: true });
  assert.equal(pin1.status, 200);
  const items3 = (await pin1.json()).items;
  assert.equal(items3.find((x: { id: string }) => x.id === v1.id)?.pinned, true);
  assert.equal(items3.find((x: { id: string }) => x.id === v2.id)?.pinned, undefined);

  // Partial save without target/targetDate/pinned preserves existing values; empty string clears
  const partial = await post({ ...card, id: v1.id, title: "Become an AI Engineer" });
  assert.equal(partial.status, 200);
  const afterPartial = (await partial.json()).items.find((x: { id: string }) => x.id === v1.id);
  assert.equal(afterPartial.target, "Ship 3 production AI systems + pass 5 mock interviews");
  assert.equal(afterPartial.targetDate, "2027-06-01");
  assert.equal(afterPartial.pinned, true);

  const cleared = await post({ ...card, id: v1.id, title: "Become an AI Engineer", target: "", targetDate: "" });
  assert.equal(cleared.status, 200);
  const afterCleared = (await cleared.json()).items.find((x: { id: string }) => x.id === v1.id);
  assert.equal(afterCleared.target, undefined);
  assert.equal(afterCleared.targetDate, undefined);
  assert.equal(afterCleared.pinned, true);

  // Partial save omitting reminder preserves existing reminder, and pinned: null unpins cleanly
  await post({ ...card, id: v1.id, title: "Become an AI Engineer", reminder: "08:45" });
  const keepRem = await post({ ...card, id: v1.id, title: "Become an AI Engineer", pinned: null });
  assert.equal(keepRem.status, 200);
  const kept = (await keepRem.json()).items.find((x: { id: string }) => x.id === v1.id);
  assert.equal(kept.reminder, "08:45");
  assert.equal(kept.pinned, undefined);
  // Re-pin v1 for summary/helper assertions below
  await post({ action: "pin", id: v1.id, pinned: true });

  // Context summary includes North Star and target details
  const summary = visionSummaryForContext("2026-12-25");
  assert.match(summary.text, /NORTH STAR/i);
  assert.match(summary.text, /Sub 50 minutes/);
  assert.match(summary.text, /target date 2027-03-15/);

  // Pure helper checks: streak survives morning (today unchecked) and counts consecutive days
  assert.equal(visionStreak(["2026-12-22", "2026-12-23", "2026-12-24"], "2026-12-25"), 3);
  assert.equal(visionStreak(["2026-12-23", "2026-12-24", "2026-12-25"], "2026-12-25"), 3);
  assert.equal(visionStreak(["2026-12-22", "2026-12-23"], "2026-12-25"), 0);
  assert.equal(visionDaysLeft("2026-12-30", "2026-12-25"), 5);
  assert.equal(visionDaysLeft("2026-12-25", "2026-12-25"), 0);
  assert.equal(visionDaysLeft("2026-12-20", "2026-12-25"), -5);
  assert.equal(visionDaysLeft(undefined, "2026-12-25"), null);
  assert.equal(visionTrail(["2026-12-24", "2026-12-25"], "2026-12-25", 7).filter((d) => d.done).length, 2);
  assert.equal(pickNorthStar(items3, "2026-12-25")?.id, v1.id);
});
