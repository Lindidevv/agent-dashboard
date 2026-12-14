import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
const files = readdirSync("deploy")
  .filter((f) => /\.test\.(ts|mjs)$/.test(f))
  .map((f) => "deploy/" + f);
const env = { ...process.env, SOL_ENABLED: "0" };
for (const args of [["--import", "tsx", "--test", "--test-concurrency=3", ...files], ["handoff/test-redact.mjs"]]) {
  const result = spawnSync(process.execPath, args, { env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
