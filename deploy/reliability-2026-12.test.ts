import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, reliability: nothing the runner waits on may hang it, and a push that couldn't go
// out is retried instead of lost.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "reliability-"));
process.env.DASHBOARD_TZ = "UTC";
process.env.NVIDIA_API_KEY = "test";
process.env.REFIT_TIMEOUT_MS = "300";

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
});

test("nemotron gives up inside its time budget when the service never answers", async () => {
  globalThis.fetch = ((_url: string, init?: RequestInit) =>
    new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
  const { nemotron } = await import("../lib/nvidia");
  const t = Date.now();
  await assert.rejects(nemotron("s", "u", { budgetMs: 1500, tries: 4 }), /Nemotron/);
  assert.ok(Date.now() - t < 4000, `took ${Date.now() - t} ms`);
  globalThis.fetch = realFetch;
});

test("a push with no phone subscribed is kept and sent once a phone subscribes", async () => {
  const webpush = (await import("web-push")).default as unknown as { sendNotification: (...a: unknown[]) => Promise<unknown> };
  const calls: string[] = [];
  webpush.sendNotification = async (sub: unknown) => {
    calls.push((sub as { endpoint: string }).endpoint);
    return {};
  };
  const { notify, retryUnsent, saveSubscription, pushedToday } = await import("../runner/notify");
  const n = await notify({ key: "t:1", kind: "coach", title: "Now: write", body: "b", href: "/", priority: 3 });
  assert.ok(n && !n.pushedAt, "nothing to push to yet");
  saveSubscription({ endpoint: "https://push.example/a", keys: { p256dh: "x", auth: "y" } } as never);
  assert.equal(await retryUnsent(), 1);
  assert.deepEqual(calls, ["https://push.example/a"]);
  assert.equal(pushedToday(true), 1);
  // Already sent: not sent again.
  assert.equal(await retryUnsent(Date.now() + 20 * 60_000), 0);
});

test("a push service error (503) is retried in the same call", async () => {
  const webpush = (await import("web-push")).default as unknown as { sendNotification: (...a: unknown[]) => Promise<unknown> };
  let n = 0;
  webpush.sendNotification = async () => {
    n++;
    if (n === 1) throw Object.assign(new Error("busy"), { statusCode: 503 });
    return {};
  };
  const { notify } = await import("../runner/notify");
  const out = await notify({ key: "t:2", kind: "system", title: "x", body: "b", href: "/", priority: 3 });
  assert.equal(n, 2);
  assert.ok(out?.pushedAt);
});

test("a hung re-plan doesn't block the next one", async () => {
  const { withRefit } = await import("../lib/autopilot");
  const hung = withRefit("2026-12-05", () => new Promise(() => {}));
  const t = Date.now();
  const second = await withRefit("2026-12-05", async () => ({ blocks: 2, kept: 0, summary: "ok", model: "t" }));
  assert.equal(second.blocks, 2);
  assert.ok(Date.now() - t < 2000);
  assert.equal((await hung).error, "timeout");
});

test("a timed-out replan cannot commit after the newer one", async (ctx) => {
  const { withRefit } = await import("../lib/autopilot");
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const writes: string[] = [];
  const outcome = { blocks: 1, kept: 0, summary: "ok", model: "test" };
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let finished!: () => void;
  const finishedA = new Promise<void>((resolve) => { finished = resolve; });
  const old = withRefit("2026-12-06", async (beginCommit) => {
    await waiting;
    if (beginCommit?.() !== false) writes.push("A");
    finished();
    return outcome;
  });
  await Promise.resolve();
  ctx.mock.timers.tick(300);
  assert.equal((await old).error, "timeout");
  await withRefit("2026-12-06", async (beginCommit) => {
    if (beginCommit?.() !== false) writes.push("B");
    return outcome;
  });
  release();
  await finishedA;
  assert.deepEqual(writes, ["B"]);
});

test("a commit in progress keeps its place until Calendar catches up", async (ctx) => {
  const { withRefit } = await import("../lib/autopilot");
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const writes: string[] = [];
  const outcome = { blocks: 1, kept: 0, summary: "ok", model: "test" };
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const first = withRefit("2026-12-06", async (beginCommit) => {
    beginCommit?.();
    writes.push("A starts");
    await waiting;
    writes.push("A ends");
    return outcome;
  });
  await Promise.resolve();
  const next = withRefit("2026-12-06", async (beginCommit) => {
    beginCommit?.();
    writes.push("B");
    return outcome;
  });
  ctx.mock.timers.tick(300);
  await new Promise<void>((resolve) => setImmediate(resolve));
  try { assert.deepEqual(writes, ["A starts"]); } finally { release(); }
  await Promise.all([first, next]);
  assert.deepEqual(writes, ["A starts", "A ends", "B"]);
});
