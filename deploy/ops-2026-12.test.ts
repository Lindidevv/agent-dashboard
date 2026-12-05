import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, ops: the disk watchdog reads /proc/stat right and alerts only on a sustained run.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ops-"));
test.after(() => fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

test("iowait: share between two /proc/stat readings", async () => {
  const { iowaitShare, readCpu } = await import("../runner/iowait");
  const a = readCpu("cpu  100 0 100 600 200 0 0 0 0 0\ncpu0 1 2 3 4 5 6 7 8\n")!;
  const b = readCpu("cpu  150 0 150 650 450 0 0 0 0 0\n")!;
  assert.deepEqual(a, { total: 1000, iowait: 200 });
  assert.equal(iowaitShare(a, b), 63, "250 of 400 ticks waiting on disk");
  assert.equal(readCpu("nonsense"), null);
});

test("iowait: five high readings in a row alert, then quiet for two hours", async () => {
  const { shouldAlert } = await import("../runner/iowait");
  const now = Date.now();
  assert.equal(shouldAlert([80, 85, 90, 70], 0, now, 50), false, "not five yet");
  assert.equal(shouldAlert([80, 85, 40, 70, 90], 0, now, 50), false, "one dip breaks the run");
  assert.equal(shouldAlert([80, 85, 90, 70, 60], 0, now, 50), true);
  assert.equal(shouldAlert([80, 85, 90, 70, 60], now - 3600_000, now, 50), false, "alerted an hour ago");
});
