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
