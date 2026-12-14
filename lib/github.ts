import { isOwner } from "./tenant";
import { canonicalRepo, githubToken, type RepoKey } from "./config";

// Repos agents may work on = AGENT_REPOS (comma-separated full names), checked against what the
// token can see. The allowlist is needed because a fine-grained token can *read* every public repo
// and GitHub reports the owner's permissions, not the token's — so "visible" ≠ "can push".
// Learning Lab is also explicitly registered here so existing installations can enable it without
// editing their root-owned env file. GitHub token access is still required. Cached 5 min.

export type RepoInfo = { name: RepoKey; base: string; private: boolean };

let cache: { at: number; repos: RepoInfo[] } | null = null;

export async function listRepos(): Promise<RepoInfo[]> {
  if (!isOwner()) return [];
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.repos;
  type Entry = { id?: number; full_name?: string; default_branch?: string; private?: boolean; archived?: boolean };
  const body: Entry[] = [];
  const signal = AbortSignal.timeout(20_000);
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/user/repos?per_page=100&sort=pushed&page=${page}`, {
      signal,
      headers: { Authorization: `Bearer ${githubToken()}`, Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    const batch = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(batch)) throw new Error(`GitHub repos: ${batch?.message ?? res.status}`);
    body.push(...batch);
    if (!res.headers.get("link")?.includes('rel="next"')) break;
  }
  const known = new Map([
    ["lindidevv/agent-dashboard", 1432538384],
    ["lindidevv/383lajme", 1245103522],
    ["lindidevv/learning-lab", 1351453038],
  ]);
  const key = (name: string) => canonicalRepo(name).toLowerCase();
  const allow = (process.env.AGENT_REPOS ?? "")
    .split(",")
    .map((s) => key(s.trim()))
    .filter(Boolean);
  if (allow.length && !allow.includes("lindidevv/learning-lab")) allow.push("lindidevv/learning-lab");
  const repos = body
    .filter(
      (r) =>
        r?.full_name &&
        !r.archived &&
        (!allow.length || allow.includes(key(r.full_name))) &&
        (!known.has(key(r.full_name)) || r.id === known.get(key(r.full_name))),
    )
    .map((r) => ({ name: r.full_name!, base: r.default_branch ?? "main", private: !!r.private }));
  cache = { at: Date.now(), repos };
  return repos;
}

export async function repoBase(repo: RepoKey): Promise<string> {
  const found = (await listRepos().catch(() => [])).find((r) => r.name === canonicalRepo(repo));
  return found?.base ?? "main";
}
