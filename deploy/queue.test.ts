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
test("startup retries a failed job read and a failed save without replaying the interrupted turn", async (t) => {
  const { Startup } = await import("../runner/recovery");
  const job = {
    id: "C-crash",
    status: "running",
    agent: "claude",
    title: "demo",
    repo: "",
    turns: [{ prompt: "original", startedAt: new Date().toISOString() }],
    pending: { prompt: "saved reply", source: "dashboard" },
  };
  store.writeJob(job as never);
  const startup = new Startup();
  const jobs = new Map();
  const failRead = t.mock.method(fs, "readFileSync", () => {
    throw new Error("EIO");
  });
  startup.restore(jobs);
  assert.equal(jobs.size, 0);
  failRead.mock.restore();
  const failWrite = t.mock.method(fs, "writeFileSync", () => {
    throw new Error("ENOSPC");
  });
  startup.restore(jobs);
  assert.equal(jobs.size, 0);
  failWrite.mock.restore();
  startup.restore(jobs);
  assert.equal(jobs.get(job.id).status, "failed");
  assert.equal(jobs.get(job.id).pending.prompt, "saved reply");
  assert.equal(store.readJob(job.id)?.turns.length, 1);
  assert.equal(startup.missing.size, 0);
});
