import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const root = (process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "queue-")));
const store = await import("../lib/store");
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
test("transient reads survive, poison messages are quarantined and replay keeps identity", (t) => {
  store.pushInbox({ kind: "sync", eventId: "unique" });
  const read = t.mock.method(fs, "readFileSync", () => {
    throw new Error("temporary");
  });
  assert.equal(store.claimInbox().length, 0);
  read.mock.restore();
  const clock = t.mock.method(Date, "now", () => Date.parse("2099-01-01"));
  const [entry] = store.claimInbox();
  assert.equal(entry.item.eventId, "unique");
  assert.equal(store.claimInbox()[0].item.eventId, "unique");
  entry.ack();
  clock.mock.restore();
  fs.writeFileSync(path.join(root, "inbox", "bad.json"), "{");
  assert.equal(store.claimInbox().length, 0);
  assert.equal(store.failedRequests().length, 1);
});
test("unchanged logs are cached, with UTF-8, partial lines, append and rotation", (t) => {
  store.appendLog("demo", { kind: "text", text: "çë" });
  const file = store.logFile("demo");
  fs.appendFileSync(file, '{"text":"in');
  assert.equal(store.readLog("demo")[0].text, "çë");
  const read = t.mock.method(fs, "readSync");
  const full = t.mock.method(fs, "readFileSync");
  store.readLog("demo");
  assert.equal(full.mock.callCount() + read.mock.callCount(), 0);
  full.mock.restore();
  read.mock.restore();
  fs.appendFileSync(file, 'coming"}\n');
  assert.equal(store.readLog("demo", 1)[0].text, "incoming");
  fs.writeFileSync(file, '{"text":"new"}\n');
  assert.deepEqual(store.readLog("demo"), [{ text: "new" }]);
});

test("failed delivery backs off and a manual retry keeps the original event", (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  store.pushInbox({ kind: "sync", eventId: "stable" });
  for (let i = 0; i < 6; i++) {
    const [item] = store.claimInbox();
    assert.equal(item.item.eventId, "stable");
    item.retry();
    assert.equal(store.claimInbox().length, 0);
    now += 70000;
  }
  const name = store.failedRequests().find((n) => n !== "bad.json")!;
  assert.ok(name);
  store.retryRequest(name);
  const [retried] = store.claimInbox();
  assert.equal(retried.item.eventId, "stable");
  retried.ack();
  assert.equal(store.claimInbox().length, 0);
});
