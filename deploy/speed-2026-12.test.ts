import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, speed: a slow outside service never holds a page.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "speed-"));
test.after(() => fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

test("swr: cold, a slow source gives the fallback within the wait; then the value; stale is served at once while it refreshes", async () => {
  const { swr } = await import("../lib/swr");
  let calls = 0;
  let release!: (v: string) => void;
  const slow = () => {
    calls++;
    return new Promise<string>((r) => (release = r));
  };
  let t = Date.now();
  assert.equal(await swr("k", slow, "fallback", { waitMs: 100, ttlMs: 50 }), "fallback");
  assert.ok(Date.now() - t < 1000);
  release("first");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await swr("k", slow, "fallback", { waitMs: 100, ttlMs: 50 }), "first");
  await new Promise((r) => setTimeout(r, 60)); // stale now
  t = Date.now();
  assert.equal(await swr("k", slow, "fallback", { waitMs: 5000, ttlMs: 50 }), "first", "stale served without waiting");
  assert.ok(Date.now() - t < 100);
  assert.equal(calls, 2, "one refresh started");
  assert.equal(await swr("k", slow, "fallback", { waitMs: 5000, ttlMs: 50 }), "first");
  assert.equal(calls, 2, "no second refresh while one is running");
  release("second");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await swr("k", slow, "fallback", { ttlMs: 50 }), "second");
});

test("swr: a failing source keeps the last good value", async () => {
  const { swr } = await import("../lib/swr");
  assert.equal(await swr("f", async () => 1, 0, { ttlMs: 0 }), 1);
  assert.equal(await swr("f", async () => { throw new Error("down"); }, 0, { ttlMs: 0 }), 1);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await swr("f", async () => { throw new Error("down"); }, 0, { ttlMs: 0 }), 1);
});
