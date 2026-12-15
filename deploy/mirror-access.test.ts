import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "private-mirror-"));
process.env.DATA_DIR = dir;
process.env.MEMORY_VAULT_DIR = join(dir, "vault");
after(() => rmSync(dir, { recursive: true, force: true }));
const { runAs, userTenant } = await import("../lib/tenant");
const face = await import("../app/api/mirror/face/route");
const notes = await import("../app/api/reckoning/route");
const owed = await import("../app/api/plan/owed/route");
const member = userTenant({ id: "user1", name: "Pat" });

test("a registered account cannot access any mirror action, including direct requests", async () => {
  await runAs(member, async () => {
    for (const action of [face.GET, face.POST, face.DELETE, notes.GET, notes.POST, owed.GET, owed.POST]) {
      const response = await action(new Request("https://app.example/api/"));
      assert.equal(response.status, 403);
    }
  });
});

test("the owner can revisit and edit a short reflection without publishing it in their journal", async () => {
  const { journalDays } = await import("../lib/journal");
  const url = "https://app.example/api/reckoning?day=2025-01-01";
  for (const answer of ["Rest", "Rest and walk"]) {
    const response = await notes.POST(new Request(url, {
      method: "POST", body: JSON.stringify({ day: "2025-01-01", answer }),
    }));
    assert.equal(response.status, 200);
    const saved = await (await notes.GET(new Request(url))).json();
    assert.equal(saved.reckoning.answer, answer);
    assert.equal(saved.reckoning.reply, undefined);
    assert.deepEqual(journalDays(), []);
  }
});

test("legacy mirror and nag notices are absent from the live queue after an upgrade", async () => {
  const { notify } = await import("../runner/notify");
  const { listNotices } = await import("../lib/notifications");
  await runAs(member, async () => {
    for (const [key, href] of [["coach:goggins:1", "/mirror#push"], ["coach:recap:1", "/mirror"], ["coach:nudge:1", "/focus"], ["coach:checkin:1", "/focus"], ["coach:start:1", "/focus"]]) {
      await notify({ key, href, title: "Reminder", body: "Test", kind: "coach", priority: 2 });
    }
    assert.deepEqual(listNotices().map(n => n.key), ["coach:start:1"]);
  });
});

test("registered accounts get planning and journal context without mirror assessments", async () => {
  const { accountabilityLines } = await import("../lib/assistant");
  const { profileInput } = await import("../lib/buddy");
  await runAs(member, () => {
    const context = [...accountabilityLines("2025-02-01"), profileInput("2025-02-01")].join("\n");
    assert.match(context, /Journal/);
    assert.doesNotMatch(context, /Accountability mirror|Kept-days streak|Said vs did|How locked in|Day scores/i);
  });
});
