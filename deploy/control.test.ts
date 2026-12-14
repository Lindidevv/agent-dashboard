import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = (process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "control-")));
const { runAs, userTenant, ownerTenant } = await import("../lib/tenant");
const { writeJob, claimInbox } = await import("../lib/store");
const { GET, POST } = await import("../app/api/chats/live/route");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
test("decisions require an explicit request and current revision; only the owner can decide", async () => {
  const at = new Date().toISOString();
  const job = {
    id: "C-test",
    title: "Demo",
    repo: "",
    agent: "claude",
    status: "waiting",
    turns: [{ result: "APPROVAL REQUIRED: Run the migration?", startedAt: at, endedAt: at, ok: true }],
    createdAt: at,
  };
  writeJob(job as never);
  const url = "http://localhost/api/chats/live";
  const reply = (revision: string) =>
    POST(new Request(url, { method: "POST", body: JSON.stringify({ action: "approve", id: job.id, revision }) }));
  const other = userTenant({ id: "other", name: "Other" });
  assert.equal((await runAs(other, () => GET(new Request(url)))).status, 403);
  assert.equal((await runAs(other, () => reply(at))).status, 403);
  const data = await (await runAs(ownerTenant(), () => GET(new Request(url)))).json();
  assert.equal(data.chats[0].approval, "Run the migration?");
  assert.equal((await reply("old")).status, 409);
  assert.equal((await reply(data.chats[0].updatedAt)).status, 202);
  assert.equal(claimInbox().length, 1);
});
test("two secondary accounts cannot read activity, search owner projects or recover requests", async () => {
  const { GET: search } = await import("../app/api/palette/route");
  const { controlSnapshot } = await import("../lib/control");
  const { failedRequests } = await import("../lib/store");
  for (const id of ["member1", "member2"]) {
    await runAs(userTenant({ id, name: id }), async () => {
      assert.throws(() => controlSnapshot(), /Owner/);
      assert.deepEqual(failedRequests(), []);
      assert.equal((await search(new Request("http://localhost/api/palette?q=project"))).status, 403);
      assert.equal(
        (
          await POST(
            new Request("http://localhost/api/chats/live", { method: "POST", body: JSON.stringify({ action: "retry", id: "bad.json" }) }),
          )
        ).status,
        403,
      );
    });
  }
});
