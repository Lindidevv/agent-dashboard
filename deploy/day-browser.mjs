// Run against an existing production build with Playwright and axe-core installed locally.
// Temporary accounts use a separate data directory. No live agent or scheduler is started.
import { chromium } from "playwright-core";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import assert from "node:assert/strict";
const dir = fs.mkdtempSync(path.join(tmpdir(), "dashboard-ui-"));
const env = {
  ...process.env,
  DASHBOARD_TZ: new Date().getUTCHours() < 12 ? "Etc/GMT-6" : "Etc/GMT+6",
  DATA_DIR: dir,
  WORK_DIR: dir,
  CODEX_HOME: dir,
  MEMORY_VAULT_DIR: dir,
  DASHBOARD_PASSWORD: crypto.randomUUID(),
  SESSION_SECRET: crypto.randomUUID(),
  NEXT_TELEMETRY_DISABLED: "1",
};
for (const key of Object.keys(env))
  if (/TOKEN|API_KEY|GOOGLE|CALENDAR|LINEAR|TICKTICK|OPENAI|GROQ|SOL_ENABLED/.test(key)) delete env[key];
const now = new Date().toISOString();
env.SOL_ENABLED = "0";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "32891"], {
  env,
  stdio: "inherit",
  windowsHide: true,
});
let browser;
try {
  const base = "http://127.0.0.1:32891";
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(base + "/login")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const login = await page.request.post(base + "/api/login", { data: { password: env.DASHBOARD_PASSWORD } });
  assert.equal(login.status(), 200);
  fs.writeFileSync(path.join(dir, "invites.json"), JSON.stringify([{ code: "EXAMPLE", createdAt: now }]));
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  assert.equal(
    (
      await guest.request.post(base + "/api/signup", {
        data: { email: "member@example.org", name: "Member", password: crypto.randomUUID(), invite: "EXAMPLE" },
      })
    ).status(),
    200,
  );
  const status = (await guest.goto(base + "/mirror")).status();
  await page.goto(base + "/calendar");
  await page.waitForTimeout(900);
  console.log(
    "mirror status",
    status,
    "vision",
    await page.locator("#vision").count(),
    "gates",
    await page.getByRole("dialog").count(),
  );
  assert.ok(status === 404 || (await guest.locator("meta[name=robots][content=noindex]").count()));
  assert.equal(await guest.getByText("Only you").count(), 0);
  assert.equal((await guest.request.get(base + "/api/reckoning")).status(), 403);
  await guest.goto(base + "/calendar");
  assert.equal(await guest.locator('[href="/mirror"]').count(), 0);

  assert.equal(await page.locator("#vision").count(), 1);

  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  page.setDefaultTimeout(30000);
  const shot = async (name) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(dir, name + ".png") });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const axe = async () => {
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
    console.log(
      "axe",
      JSON.stringify(
        await page.evaluate(async () =>
          (await window.axe.run("#main")).violations
            .filter((v) => ["critical", "serious"].includes(v.impact))
            .map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)]),
        ),
      ),
    );
  };
  await page.waitForLoadState("networkidle");
  await shot("empty");
  await btn("Add vision").click();
  await page.getByLabel("What are you working towards?").fill("Run the coast trail");
  await page.getByLabel("Why it matters").fill("Build up to the first 10 km, one run at a time.");
  await page.getByLabel("Daily reminder").fill("08:30");
  await btn("Save vision").click();
  await btn("Check in for Run the coast trail").click();
  await page.waitForSelector("#vision .vision-check[aria-pressed=true]");
  await page.reload();
  await page.waitForSelector("#vision .vision-check[aria-pressed=true]");
  assert.equal((await (await guest.request.get(base + "/api/vision")).json()).items.length, 0);
  await shot("today-phone");
  await axe();
  await page.setViewportSize({ width: 768, height: 960 });
  await shot("today-tablet");
  await axe();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await btn("Block time").click();
  await page.getByLabel("Focus on").fill("Map the route");
  await btn("15 min").click();
  await btn("Add block").click();
  await page.getByText("Map the route", { exact: true }).first().waitFor();
  await shot("today-wide");
  await axe();
  await page.goto(base + "/mirror");
  await page.getByLabel("What helped").fill("A shorter route helped.");
  await btn("Save reflection").click();
  await page.getByText("Reflection saved").waitFor();
  await page.reload();
  assert.equal(await page.locator("#note").inputValue(), "A shorter route helped.");
  await shot("reflect");
  await axe();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("reflect-phone");
  await page.goto(base + "/calendar");
  await page.waitForLoadState("networkidle");
  await btn("Add vision").click();
  await page.waitForTimeout(950);
  const reminder = await page.getByLabel("Daily reminder").boundingBox();
  assert.ok(reminder && reminder.y + reminder.height < page.viewportSize().height - 72);
  await page.screenshot({path:path.join(dir, "form-phone.png")});
  await axe();
  assert.deepEqual(errors, []);
  console.log("Browser tests passed", dir);
} catch (e) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(dir, "failure.png") }).catch(() => {});
  throw e;
} finally {
  await browser?.close();
  server.kill();
}
