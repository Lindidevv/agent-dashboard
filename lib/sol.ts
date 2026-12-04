import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { codexBin } from "./config";
import { anyJSON } from "./llm";
import { isOwner } from "./tenant";

// Sol (gpt-6.2-sol since 2026-12-04, gpt-6.1-sol before) through the Codex CLI on Lind's ChatGPT login (v5): the Roast room judge and the Day
// assistant's plans/briefings. Tool-free and read-only — the model only reads the prompt on stdin and
// writes its last message to a file. One call at a time, so a room and a briefing never pile up on
// the plan's limits. Runs wherever CODEX_HOME is set (the runner; the web app has it too).

export const SOL_MODEL = () => process.env.SOL_MODEL || "gpt-6.2-sol";
export const SOL_EFFORT = () => process.env.SOL_EFFORT ?? "medium";
// 6.2 needs a recent Codex CLI; an older one (or an account without it) is refused with model_not_found.
// Then Sol answers on the fallback model, and stays on it until the runner restarts.
const FALLBACK = () => process.env.SOL_FALLBACK_MODEL ?? "gpt-6.1-sol";
export const solModels = () => [...new Set([SOL_MODEL(), FALLBACK()].filter(Boolean))];
export const modelMissing = (err: string) => /model_not_found|model_not_in_accessible_catalog|model is not supported/i.test(err);
let missing = new Set<string>();
const solModel = () => solModels().find((m) => !missing.has(m)) ?? SOL_MODEL();
// Sol is the owner's ChatGPT login. Every other account gets the same work done by its own providers.
export const solLabel = () => (isOwner() ? `${solModel()} · ${SOL_EFFORT()}` : "your AI");
export const solEnabled = () => process.env.SOL_ENABLED !== "0";

const TOOLS_OFF = ["shell_tool", "unified_exec", "apps", "plugins", "browser_use", "image_generation", "view_image"].flatMap((f) => ["--disable", f]);

let chain: Promise<unknown> = Promise.resolve();

function once(prompt: string, timeoutMs: number, model: string, effort: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sol-"));
    const out = path.join(dir, "last.txt");
    const child = spawn(
      codexBin(),
      // mcp_servers={} drops any MCP servers from the shared Codex config: Sol gets no tools at all.
      ["exec", "-m", model, "-c", `model_reasoning_effort=${effort}`, "-c", "mcp_servers={}", "-s", "read-only", ...TOOLS_OFF, "--skip-git-repo-check", "-o", out, "-"],
      { cwd: dir, env: process.env, stdio: ["pipe", "ignore", "pipe"] },
    );
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let text = "";
      try {
        text = fs.readFileSync(out, "utf8").trim();
      } catch {
        /* no answer written */
      }
      fs.rmSync(dir, { recursive: true, force: true });
      if (text) resolve(text);
      else reject(new Error(`${model} gave no answer (exit ${code}): ${err.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300)}`));
    });
    child.stdin.end(prompt);
  });
}

// Another account's "Sol": plain text from its own providers (asked for as JSON so every provider answers alike).
async function ownText(system: string, user: string, timeoutMs: number): Promise<string> {
  const out = await anyJSON<{ text: string }>(`${system}
Put your whole answer, as you would have written it, in {"text": string}.`, user, { timeoutMs: Math.min(timeoutMs, 120_000), maxTokens: 6000 });
  if (typeof out?.text !== "string" || !out.text.trim()) throw new Error("No AI answered (add or check a key in Settings → AI keys)");
  return out.text.trim();
}

// One answer, on the first model this login can use.
async function answer(prompt: string, timeoutMs: number, effort: string): Promise<string> {
  for (;;) {
    const model = solModel();
    try {
      return await once(prompt, timeoutMs, model, effort);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!modelMissing(msg) || solModels().every((m) => m === model || missing.has(m))) throw e;
      missing = new Set([...missing, model]);
      console.warn(`sol: ${model} isn't available on this Codex login, using ${solModel()}`);
    }
  }
}

// Plain text from Sol, queued behind any call already running. effort: low for quick sorting jobs.
export function sol(system: string, user: string, timeoutMs = 6 * 60_000, effort = SOL_EFFORT()): Promise<string> {
  if (!isOwner()) return ownText(system, user, timeoutMs);
  if (!solEnabled()) return Promise.reject(new Error("Sol is turned off (SOL_ENABLED=0)."));
  const id = crypto.randomBytes(4).toString("hex");
  const prompt = `${system}\n\n----- input ${id} -----\n${user}\n----- end of input ${id} -----`;
  const run = chain.then(() => answer(prompt, timeoutMs, effort));
  chain = run.catch(() => null);
  return run;
}

// Sol asked for one JSON object; null when it answered something else or failed.
export async function solJSON<T>(system: string, user: string, timeoutMs?: number, effort?: string): Promise<Partial<T> | null> {
  if (!isOwner()) return anyJSON<T>(system, user, { timeoutMs: Math.min(timeoutMs ?? 120_000, 120_000), maxTokens: 6000 });
  const raw = await sol(`${system}\nReturn ONLY one JSON object — no prose, no code fences.`, user, timeoutMs, effort).catch((e) => (console.warn("sol:", e instanceof Error ? e.message : e), ""));
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as Partial<T>;
  } catch {
    return null;
  }
}
