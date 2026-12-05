import fs from "node:fs";
import path from "node:path";
import { dataDir, vaultDir } from "./tenant";

// Short- and long-term goals live in the Syncthing vault so Lind can edit them in Obsidian and the
// planner reads the same file. One markdown list, one goal per line:
//
//   - [ ] now Ship the 383 subscriber funnel | next: write the landing copy | why: first revenue | due: 2026-11-15 | weekly: 6h
//
// horizon is now / short / long. `next:` is the concrete next action the planner reserves time for,
// `why:` is the reason to keep going, `due:` an optional target date,
// `weekly:` the focus time Lind wants on it each week (the Coach measures progress against it). Ticks are kept on the line.


export type GoalHorizon = "now" | "short" | "long";

export type Goal = {
  id: string;
  horizon: GoalHorizon;
  title: string;
  next: string;
  why: string;
  due?: string;
  weeklyMin?: number; // focus minutes a week ("weekly: 6h" / "90m")
  done: boolean;
};

// "6h", "1h30", "90m", "90" → minutes (5 min … 80 h).
export function parseWeekly(v: string | undefined): number | undefined {
  const m = v?.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?)?\s*(\d+)?\s*(m|min|mins|minutes?)?$/);
  if (!m) return undefined;
  const n = m[2] ? Number(m[1]) * 60 + Number(m[3] ?? 0) : Number(m[1]);
  return Number.isFinite(n) && n >= 5 && n <= 4800 ? Math.round(n) : undefined;
}
const fmtWeekly = (n: number) => (n % 60 ? `${Math.floor(n / 60) ? `${Math.floor(n / 60)}h` : ""}${n % 60}m` : `${n / 60}h`);

const HORIZONS: Record<string, GoalHorizon> = {
  now: "now",
  today: "now",
  doing: "now",
  focus: "now",
  short: "short",
  soon: "short",
  "short-term": "short",
  shortterm: "short",
  next: "short",
  long: "long",
  later: "long",
  someday: "long",
  "long-term": "long",
  longterm: "long",
};

// The goals live in the dashboard's own data (data/goals.md) and are mirrored to the vault's
// "100 - Me/Goals.md" for Obsidian whenever the vault folder is writable. Before v5.1 the vault file
// was the only copy, so it's still read when the data copy doesn't exist yet.
export const goalsFile = () => path.join(vaultDir(), "100 - Me", "Goals.md");
const dataGoalsFile = () => path.join(dataDir(), "goals.md");

const clip = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const validDate = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

export function goalSlug(title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "goal";
}

const goalId = (title: string) => `goal-${goalSlug(title)}`;
// 2026-12-05: a goal keeps its id when renamed (its plan, talks, metric log and tasks hang off it). The
// id is stored on the line as "| id: goal-…"; a line without one (older files, a goal typed in Obsidian)
// gets the id its title gives, which is the id it always had.
const ID = /^goal-[a-z0-9-]{1,64}$/;
const stored = new WeakSet<Goal>();

function parseLine(line: string): Goal | null {
  const m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/);
  if (!m) return null;
  const done = m[1].toLowerCase() === "x";
  const body = m[2].trim();
  // Horizon may be bare ("now …"), bracketed ("[now] …") or separated by a dot/dash.
  const head = body.match(/^\[?([A-Za-z-]+)\]?[\s:·.–-]+(.+)$/);
  if (!head) return null;
  const horizon = HORIZONS[head[1].toLowerCase()];
  if (!horizon) return null;
  const parts = head[2]
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean);
  let title = parts.shift() ?? "";
  let next = "";
  let why = "";
  let due: string | undefined;
  let weeklyMin: number | undefined;
  let id: string | undefined;
  for (const part of parts) {
    const kv = part.match(/^(next|why|due|by|target|weekly|id)\s*:\s*(.+)$/i);
    if (!kv) {
      title = [title, part].filter(Boolean).join(" — ");
      continue;
    }
    const key = kv[1].toLowerCase();
    const value = kv[2].trim();
    if (key === "id") id = ID.test(value) ? value : undefined;
    else if (key === "next") next = value;
    else if (key === "why") why = value;
    else if (key === "weekly") weeklyMin = parseWeekly(value);
    else due = value;
  }
  // Also accept a bare leading target date: "- [ ] now 2026-11-15 Ship the funnel".
  const leading = title.match(/^(\d{4}-\d{2}-\d{2})\s+(.+)$/);
  if (leading) {
    due ??= leading[1];
    title = leading[2];
  }
  title = title.replace(/\s+/g, " ").trim();
  if (!title) return null;
  const g: Goal = { id: id ?? goalId(title), horizon, title: clip(title), next: clip(next), why: clip(why), due: validDate(due), weeklyMin, done };
  if (id) stored.add(g);
  return g;
}

// Stored ids claim theirs first, so a new goal whose title gives a renamed goal's old id gets a
// suffix instead of taking that goal's plan.
function withUniqueIds(goals: Goal[]): Goal[] {
  const owner = new Map<string, Goal>();
  for (const g of goals) if (stored.has(g) && !owner.has(g.id)) owner.set(g.id, g);
  const taken = new Set(owner.keys());
  return goals.map((g) => {
    if (owner.get(g.id) === g) return g;
    let id = g.id;
    for (let n = 2; taken.has(id); n++) id = `${g.id}-${n}`;
    taken.add(id);
    return id === g.id ? g : { ...g, id };
  });
}

export function readGoals(): Goal[] {
  try {
    const md = fs.existsSync(dataGoalsFile()) ? fs.readFileSync(dataGoalsFile(), "utf8") : fs.readFileSync(goalsFile(), "utf8");
    return withUniqueIds(md.split("\n").map(parseLine).filter((g): g is Goal => g !== null));
  } catch {
    return [];
  }
}

// Active = what the day planner may schedule. Long-horizon goals stay visible on the Goals page but
// never crowd out the three things that matter this week.
export function activeGoals(max = 3): Goal[] {
  return readGoals()
    .filter((g) => !g.done && (g.horizon === "now" || g.horizon === "short"))
    .sort((a, z) => (a.horizon === z.horizon ? 0 : a.horizon === "now" ? -1 : 1))
    .slice(0, max);
}

export function goalById(id: string | undefined): Goal | undefined {
  if (!id) return undefined;
  return readGoals().find((g) => g.id === id);
}

// Saves the goals; `vault` says whether the Obsidian copy was updated too.
export function writeGoals(goals: Goal[]): { ok: boolean; vault: boolean; error?: string } {
  const clean = withUniqueIds(
    goals
      .map((g): Goal | null => {
        const title = String(g.title ?? "").replace(/\s+/g, " ").trim();
        if (!title) return null;
        const keep = typeof g.id === "string" && ID.test(g.id);
        const out: Goal = {
          id: keep ? g.id : goalId(title),
          horizon: HORIZONS[String(g.horizon ?? "").toLowerCase()] ?? "short",
          title: clip(title),
          next: clip(String(g.next ?? "").trim()),
          why: clip(String(g.why ?? "").trim()),
          due: validDate(g.due),
          weeklyMin: typeof g.weeklyMin === "number" ? parseWeekly(String(g.weeklyMin)) : undefined,
          done: !!g.done,
        };
        if (keep) stored.add(out);
        return out;
      })
      .filter((g): g is Goal => g !== null),
  );
  const md = [
    "---",
    "tags: [me, goals]",
    `modified: ${new Date().toISOString()}`,
    "source: agents.383ks.com",
    "---",
    "",
    "# Goals",
    "",
    ...clean.map(
      (g) =>
        `- [${g.done ? "x" : " "}] ${g.horizon} ${g.title}${g.next ? ` | next: ${g.next}` : ""}${g.why ? ` | why: ${g.why}` : ""}${g.due ? ` | due: ${g.due}` : ""}${g.weeklyMin ? ` | weekly: ${fmtWeekly(g.weeklyMin)}` : ""} | id: ${g.id}`,
    ),
    "",
  ].join("\n");
  const save = (file: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.${process.pid}.tmp`, md);
    fs.renameSync(`${file}.${process.pid}.tmp`, file);
  };
  try {
    save(dataGoalsFile());
  } catch (e) {
    return { ok: false, vault: false, error: e instanceof Error ? e.message : String(e) };
  }
  try {
    save(goalsFile());
    return { ok: true, vault: true };
  } catch {
    return { ok: true, vault: false };
  }
}
