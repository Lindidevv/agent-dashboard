import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quick-block-"));
process.env.DATA_DIR = dir;
process.env.DASHBOARD_TZ = "Pacific/Honolulu";
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { runAs, userTenant } = await import("../lib/tenant");
const { POST } = await import("../app/api/plan/quick/route");
const { POST: update } = await import("../app/api/plan/blocks/route");
const member = userTenant({ id: "member", name: "Member", tz: "Asia/Tokyo" });
const day = "2026-01-06"; // Already Tuesday in Tokyo.
const quick = (start: string, length = 25) => POST(new Request("http://localhost/api/plan/quick", {
  method: "POST", body: JSON.stringify({ day, start, length, title: "  Sketch a plan  " }),
}));

test("a member can reserve local focus time and finish it on the usual timeline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-05T23:10:00Z") });
  await runAs(member, async () => {
    const response = await quick("08:15");
    assert.equal(response.status, 201);
    const { block } = await response.json();
    assert.equal(block.title, "Sketch a plan");
    assert.equal(block.end, "08:40");
    assert.equal(block.pinned, true);
    const done = await update(new Request("http://localhost/api/plan/blocks", {
      method: "POST", body: JSON.stringify({ day, id: block.id, action: "done" }),
    }));
    assert.equal((await done.json()).plan.blocks[0].status, "done");
  });
  assert.equal((await quick("08:15")).status, 409);
});

test("simultaneous bookings cannot overlap or use past time, but adjacent blocks fit", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-05T23:10:00Z") });
  await runAs(member, async () => {
    const responses = await Promise.all([quick("09:00"), quick("09:20")]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    assert.equal((await quick("09:45")).status, 201);
    assert.equal((await quick("08:00")).status, 409);
    assert.equal((await quick("23:55")).status, 400);
  });
});

test("quick block links to a valid goal and rejects unknown or done goals", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-05T23:10:00Z") });
  const { writeGoals } = await import("../lib/goals");
  await runAs(member, async () => {
    writeGoals([
      { id: "goal-ml", horizon: "now", title: "Build ML systems", next: "Train eval", why: "AI career", done: false },
      { id: "goal-old", horizon: "short", title: "Old finished goal", next: "", why: "", done: true },
    ]);

    const bad = await POST(new Request("http://localhost/api/plan/quick", {
      method: "POST",
      body: JSON.stringify({ day, start: "10:30", length: 30, title: "Study transformers", goalId: "goal-missing" }),
    }));
    assert.equal(bad.status, 400);

    const doneGoal = await POST(new Request("http://localhost/api/plan/quick", {
      method: "POST",
      body: JSON.stringify({ day, start: "10:30", length: 30, title: "Study transformers", goalId: "goal-old" }),
    }));
    assert.equal(doneGoal.status, 400);

    const ok = await POST(new Request("http://localhost/api/plan/quick", {
      method: "POST",
      body: JSON.stringify({ day, start: "10:30", length: 30, title: "Study transformers", goalId: "goal-ml" }),
    }));
    assert.equal(ok.status, 201);
    const { block } = await ok.json();
    assert.equal(block.goalId, "goal-ml");
  });
});
