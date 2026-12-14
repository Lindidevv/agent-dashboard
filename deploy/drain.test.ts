import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

test("a draining runner acknowledges the release without consuming queued work", { timeout: 35000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drain-"));
  const flag = path.join(dir, "runner.drain");
  const request = path.join(dir, "inbox", "test.json");
  fs.mkdirSync(path.dirname(request));
  fs.writeFileSync(request, JSON.stringify({ kind: "sync" }));
  fs.writeFileSync(flag, "test-release");
  const child = spawn(process.execPath, ["--import", "tsx", "runner/index.ts"], {
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DATA_DIR: dir,
      WORK_DIR: dir,
      HOME: dir,
      TMP: dir,
      TEMP: dir,
      SOL_ENABLED: "0",
    },
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  child.stderr.on("data", (c) => {
    errors += c;
  });
  const exit = once(child, "exit");
  try {
    const beat = path.join(dir, "runner-heartbeat.json");
    for (let i = 0; i < 200 && !fs.existsSync(beat) && child.exitCode === null; i++) await delay(100);
    assert.ok(fs.existsSync(beat), errors);
    const snapshot = JSON.parse(fs.readFileSync(beat, "utf8"));
    assert.equal(snapshot.drained, "test-release");
    assert.equal(snapshot.draining, true);
    assert.ok(fs.existsSync(request));
  } finally {
    child.kill();
    await exit;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
