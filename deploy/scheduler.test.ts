import test from "node:test";
import assert from "node:assert/strict";
import { Lanes } from "../runner/lanes";
test("slow sync does not block stop requests or overlap itself during drain", async () => {
  const lanes = new Lanes();
  let unblock!: () => void;
  const slow = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const calls: string[] = [];
  lanes.start("sync", () => slow);
  lanes.start("sync", async () => {
    calls.push("duplicate");
  });
  lanes.start("inbox", async () => {
    calls.push("stop");
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["stop"]);
  assert.equal(lanes.busy, true);
  unblock();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lanes.busy, false);
});
