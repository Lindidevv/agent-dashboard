import { canonicalRepo } from "../lib/repo-name";
import { runAs, userTenant } from "../lib/tenant";
import test from "node:test";
import assert from "node:assert/strict";
import { listRepos } from "../lib/github";
test("legacy configuration finds the renamed repo on page two and rejects a reused name", async (t) => {
  process.env.GITHUB_TOKEN = "dummy";
  process.env.AGENT_REPOS = "Lind-hack/agent-dashboard";
  t.mock.method(globalThis, "fetch", (url: string) =>
    url.includes("&page=2")
      ? Response.json([{ id: 1432538384, full_name: "Lindidevv/agent-dashboard" }])
      : Response.json([{ id: 22, full_name: "Lind-hack/agent-dashboard" }], {
          headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
        }),
  );
  assert.deepEqual(
    (await listRepos()).map((r) => r.name),
    ["Lindidevv/agent-dashboard"],
  );
  assert.deepEqual(await runAs(userTenant({ id: "other", name: "Ola" }), listRepos), []);
});

test("a remembered unrelated repository keeps its owner", () => {
  assert.equal(canonicalRepo("Lind-hack/unrelated"), "Lind-hack/unrelated");
  assert.equal(canonicalRepo("Lind-hack/agent-dashboard"), "Lindidevv/agent-dashboard");
});
