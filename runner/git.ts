import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { githubToken, WORK_DIR, type RepoKey } from "../lib/config";

const exec = promisify(execFile);

// The token only ever travels as a per-command header — it is never written to a remote URL
// or git config, so the agent (which runs in the same checkout) can't read it back from there.
function authArgs(): string[] {
  const basic = Buffer.from(`x-access-token:${githubToken()}`).toString("base64");
  return ["-c", `http.https://github.com/.extraheader=Authorization: Basic ${basic}`];
}

// Error messages from execFile include the full command line — which carries the auth header — so
// they are rebuilt from the subcommand and a scrubbed stderr before they can reach logs, the UI or Linear.
const scrub = (s: string) => s.replace(/(extraheader=)?Authorization: Basic [A-Za-z0-9+/=]+/g, "[redacted]").replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, "[redacted]");

export async function git(cwd: string, args: string[], withAuth = false): Promise<string> {
  try {
    const { stdout } = await exec("git", [...(withAuth ? authArgs() : []), ...args], {
      cwd,
      timeout: 5 * 60_000,
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout.trim();
  } catch (err) {
    const stderr = String((err as { stderr?: string })?.stderr ?? "").trim();
    throw new Error(scrub(`git ${args[0]} failed${stderr ? `: ${stderr.slice(-600)}` : ""}`));
  }
}

// One clone/fetch/worktree change per repo at a time: Ask-all starts several agents on the same repo
// at once, and concurrent `git clone`/`fetch` into one directory collide.
const repoLocks = new Map<string, Promise<unknown>>();
function withRepoLock<T>(repo: string, fn: () => Promise<T>): Promise<T> {
  const prev = repoLocks.get(repo) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  repoLocks.set(repo, next);
  return next;
}

const repoDir = (repo: RepoKey) => path.join(WORK_DIR, "repos", repo.replace("/", "__"));
export const worktreeDir = (jobId: string) => path.join(WORK_DIR, "wt", jobId);

// New work branches off `base`; a hand-off continues `fromBranch` exactly where the PC left it, or (v2)
// starts at `fromSha`, the PC snapshot commit published under the hidden ref `fetchRef`.
type WorktreeOpts = { repo: RepoKey; base: string; jobId: string; branch: string; fromBranch?: string; fromSha?: string; fetchRef?: string };

export function ensureWorktree(opts: WorktreeOpts) {
  return withRepoLock(opts.repo, () => ensureWorktreeLocked(opts));
}

// The VPS's one disk also holds 383's database and pipelines. A checkout plus an `npm install` is
// about 1 GB; on 2026-10-28 they filled the disk and `git worktree add` died half-way
// ("No space left on device"). Below this, a new checkout is refused with a message instead.
const MIN_FREE_BYTES = 4 * 1024 ** 3;

export function freeBytes(dir = WORK_DIR): number {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return Number.POSITIVE_INFINITY; // can't tell: don't block work on it
  }
}

// What a checkout rebuilds by itself: dropped once its chat has been idle a day. The code, its
// commits and the branch stay, so the chat can go on (the agent installs again).
const REBUILDABLE = ["node_modules", ".next"];
const IDLE_MS = 24 * 60 * 60 * 1000;

/** Frees the rebuildable parts of idle chats' checkouts; returns the checkouts it slimmed. */
export function sweepWorktrees(lastActive: (jobId: string) => number | undefined, busy: Set<string>, now = Date.now()): string[] {
  const root = path.join(WORK_DIR, "wt");
  if (!fs.existsSync(root)) return [];
  const slimmed: string[] = [];
  for (const id of fs.readdirSync(root)) {
    if (busy.has(id)) continue;
    const dir = path.join(root, id);
    // A checkout with no chat of its name counts as idle by its own age.
    let seen = lastActive(id);
    if (seen === undefined) {
      try {
        seen = fs.statSync(dir).mtimeMs;
      } catch {
        continue;
      }
    }
    if (now - seen < IDLE_MS) continue;
    let did = false;
    for (const name of REBUILDABLE) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { recursive: true, force: true });
        did = true;
      }
    }
    if (did) slimmed.push(id);
  }
  return slimmed;
}

async function ensureWorktreeLocked(opts: WorktreeOpts) {
  const dir = repoDir(opts.repo);
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await git(path.dirname(dir), ["clone", `https://github.com/${opts.repo}.git`, dir], true);
  }
  await git(dir, ["fetch", "--prune", "origin"], true);
  if (opts.fetchRef && /^refs\/agent-handoff\/[\w-]+\/\d+$/.test(opts.fetchRef)) {
    await git(dir, ["fetch", "origin", `+${opts.fetchRef}:${opts.fetchRef}`], true);
  }
  // Hand-off context lives beside the code and must never be committed.
  const exclude = path.join(dir, ".git", "info", "exclude");
  if (!fs.existsSync(exclude) || !fs.readFileSync(exclude, "utf8").includes(".handoff/")) {
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, "\n.handoff/\n");
  }
  const wt = worktreeDir(opts.jobId);
  if (!fs.existsSync(wt)) {
    const free = freeBytes();
    if (free < MIN_FREE_BYTES) {
      throw new Error(`The VPS disk is nearly full (${(free / 1024 ** 3).toFixed(1)} GB free): no new checkout until space is freed.`);
    }
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    await git(dir, ["worktree", "prune"]);
    const start = opts.fromSha && /^[0-9a-f]{40}$/.test(opts.fromSha) ? opts.fromSha : `origin/${opts.fromBranch ?? opts.base}`;
    await git(dir, ["worktree", "add", "-B", opts.branch, wt, start]);
  }
  return wt;
}

// Read-only view of a repo at origin/<base> for a Roast room's evidence pack: tracked entries with
// their mode (symlinks = 120000, rejected by the caller) and size, plus readers that never check out.
export function repoTree(repo: RepoKey, base: string) {
  return withRepoLock(repo, async () => {
    const dir = repoDir(repo);
    if (!fs.existsSync(path.join(dir, ".git"))) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      await git(path.dirname(dir), ["clone", `https://github.com/${repo}.git`, dir], true);
    }
    await git(dir, ["fetch", "--prune", "origin"], true);
    // Pinned inside the lock: a later fetch can't change what the pack reads.
    const ref = await git(dir, ["rev-parse", `origin/${base}^{commit}`]);
    const entries = (await git(dir, ["ls-tree", "-r", "-l", ref]))
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [meta, file] = l.split("\t");
        const [mode, type, , size] = meta.split(/\s+/);
        return { path: file, mode, type, size: Number(size) || 0 };
      });
    return {
      ref,
      entries,
      show: (file: string) => git(dir, ["show", `${ref}:${file}`]),
      log: () => git(dir, ["log", "-n", "30", "--date=short", "--format=%h %ad %s", ref]),
    };
  });
}

export async function removeWorktree(repo: RepoKey, jobId: string) {
  const wt = worktreeDir(jobId);
  if (!fs.existsSync(wt)) return;
  await git(repoDir(repo), ["worktree", "remove", "--force", wt]).catch(() => fs.rmSync(wt, { recursive: true, force: true }));
}

// Commits anything the agent left uncommitted, then pushes the branch. Returns false when there is nothing to push.
export async function pushBranch(wt: string, base: string, branch: string, jobId: string): Promise<boolean> {
  if (await git(wt, ["status", "--porcelain"])) {
    await git(wt, ["add", "-A"]);
    await git(wt, ["commit", "-m", `${jobId}: uncommitted agent changes`]);
  }
  const ahead = Number(await git(wt, ["rev-list", "--count", `origin/${base}..HEAD`]));
  if (!ahead) return false;
  await git(wt, ["push", "origin", `HEAD:refs/heads/${branch}`], true);
  return true;
}

// Take-back: commit leftovers and publish the branch even if it has nothing beyond base. Returns its tip.
export async function publishBranch(wt: string, branch: string, jobId: string): Promise<string> {
  if (await git(wt, ["status", "--porcelain"])) {
    await git(wt, ["add", "-A"]);
    await git(wt, ["commit", "-m", `${jobId}: uncommitted agent changes`]);
  }
  await git(wt, ["push", "origin", `HEAD:refs/heads/${branch}`], true);
  return git(wt, ["rev-parse", "HEAD"]);
}

export async function ensurePullRequest(opts: { repo: RepoKey; base: string; branch: string; title: string; body: string }): Promise<string | null> {
  const headers = {
    Authorization: `Bearer ${githubToken()}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const owner = opts.repo.split("/")[0];
  const existing = await fetch(`https://api.github.com/repos/${opts.repo}/pulls?head=${owner}:${opts.branch}&state=open`, { headers, signal: AbortSignal.timeout(30_000) });
  const open = (await existing.json().catch(() => [])) as { html_url?: string }[];
  if (Array.isArray(open) && open[0]?.html_url) return open[0].html_url;
  const res = await fetch(`https://api.github.com/repos/${opts.repo}/pulls`, {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers,
    body: JSON.stringify({ title: opts.title, head: opts.branch, base: opts.base, body: opts.body }),
  });
  const pr = (await res.json().catch(() => null)) as { html_url?: string; message?: string } | null;
  if (!res.ok) throw new Error(`GitHub PR: ${pr?.message ?? res.status}`);
  return pr?.html_url ?? null;
}
