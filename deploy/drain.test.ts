import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { pathToFileURL } from "node:url";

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

test("a duplicate stop is persisted once while Linear is hung", { timeout: 35000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stop-"));
  const infile = path.join(dir, "inbox");
  const file = path.join(dir, "jobs", "C-stop.json");
  fs.mkdirSync(path.dirname(file));
  fs.mkdirSync(infile);
  const started = new Date().toISOString();
  fs.writeFileSync(
    file,
    JSON.stringify({
      id: "C-stop",
      title: "offline",
      repo: "",
      agent: "claude",
      status: "waiting",
      createdAt: started,
      updatedAt: started,
      turns: [],
    }),
  );
  // No external providers or local agent CLIs in this fixture.
  const fixture = path.join(dir, "offline.mjs");
  fs.writeFileSync(
    fixture,
    `
    import fs from "node:fs";
    import path from "node:path";
    import cp from "node:child_process";
    import {syncBuiltinESMExports} from "node:module";
    globalThis.fetch=async(url)=>{
      if(String(url).includes("linear.app")) {
        fs.writeFileSync(path.join(process.env.DATA_DIR,"blocked"),"1");
        return new Promise(()=>{});
      }
      throw Error("offline");
    };
    for(const name of ["spawn","exec","execSync","execFile","execFileSync","spawnSync"]) cp[name]=()=>{throw Error("offline");};
    syncBuiltinESMExports();
  `,
  );
  const child = spawn(process.execPath, ["--import", "tsx", "--import", pathToFileURL(fixture).href, "runner/index.ts"], {
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DATA_DIR: dir,
      WORK_DIR: dir,
      HOME: dir,
      TMP: dir,
      TEMP: dir,
      MEMORY_VAULT_DIR: dir,
      SOL_ENABLED: "0",
      LINEAR_API_KEY: "fake",
    },
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const exit = once(child, "exit");
  let errors = "";
  child.stderr.on("data", (c) => {
    errors += c;
  });
  try {
    const blocked = path.join(dir, "blocked");
    for (let i = 0; i < 160 && !fs.existsSync(blocked) && child.exitCode === null; i++) await delay(100);
    assert.ok(fs.existsSync(blocked), errors);
    const start = performance.now();
    for (const n of [1, 2])
      fs.writeFileSync(path.join(infile, n + ".json"), JSON.stringify({ kind: "cancel", jobId: "C-stop", eventId: "same" }));
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
    for (let i = 0; i < 100 && read().status !== "cancelled"; i++) await delay(70);
    const elapsed = Math.round(performance.now() - start);
    t.diagnostic("Stop persisted in " + elapsed + " ms with Linear unavailable");
    assert.equal(read().status, "cancelled", errors);
    assert.deepEqual(read().seenEvents, ["same"]);
    assert.ok(elapsed < 7000);
  } finally {
    child.kill("SIGKILL");
    await exit;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
