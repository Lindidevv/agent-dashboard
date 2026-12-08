import fs from "node:fs";
import path from "node:path";
import { addDays, dayString } from "./calendar";
import { activeGoals } from "./goals";
import { readJournal } from "./journal";
import { activeBlocks, readPlan } from "./plan-store";
import { dataDir, userTz } from "./tenant";
import { effortOf, listTodos, similarTitle, type Todo } from "./todos";

// Lind's work timeline (2026-12-07, Lind: "the pipeline should know what I did during the day, the
// week and the month, so it understands what I'm dealing with and what matters more"). One plain-text
// picture, newest first: today so far (his journal and Buddy talks, tasks finished, blocks kept or
// missed), each day of the last week, the month per goal, and the deadlines ahead. Both the task
// creator (memory → tasks) and the day planner read it. Everything here comes from his own data.

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();

function recap(day: string): { score?: number; focusMin?: number } {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir(), "coach", `recap-${day}.json`), "utf8")) as { score?: unknown; focusMin?: unknown } | null;
    return { score: typeof j?.score === "number" ? j.score : undefined, focusMin: typeof j?.focusMin === "number" ? j.focusMin : undefined };
  } catch {
    return {};
  }
}

function blocksOf(day: string, nowClock?: string) {
  const blocks = activeBlocks(readPlan(day)).filter((b) => b.kind !== "break");
  const done = blocks.filter((b) => b.status === "done");
  // A block whose time has passed without being done was missed; later ones are still ahead.
  const missed = blocks.filter((b) => b.status !== "done" && b.status !== "moved" && (!nowClock || b.end <= nowClock) && b.status !== "running");
  return { total: blocks.length, done, missed };
}

// Each day's finished tasks, one per kind of work: repeated copies (the same alert closed ten times)
// would read as ten things done.
function doneOn(all: Todo[], tz: string): Map<string, Todo[]> {
  const by = new Map<string, Todo[]>();
  for (const t of all) {
    if (!t.done || !t.doneAt || !Number.isFinite(Date.parse(t.doneAt))) continue;
    const d = dayString(tz, new Date(t.doneAt));
    const day = by.get(d) ?? [];
    if (!day.some((x) => similarTitle(x.title, t.title))) by.set(d, [...day, t]);
  }
  return by;
}

export function workTimeline(today: string, opts: { now?: Date; maxChars?: number } = {}): string {
  const tz = userTz();
  const now = opts.now ?? new Date();
  const nowClock = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const all = listTodos();
  const finished = doneOn(all, tz);
  const goals = activeGoals(6);
  const goalName = new Map(goals.map((g) => [g.id, g.title]));
  const out: string[] = [];

  // Today so far.
  const j = readJournal(today).entries;
  const b = blocksOf(today, nowClock);
  out.push(
    [
      `TODAY ${today} (now ${nowClock}):`,
      ...j.slice(-8).map((e) => `- ${e.source === "buddy" ? "told the Buddy" : "journal"} ${e.at.slice(11, 16)}: ${clip(one(e.text), 400)}`),
      `- finished: ${(finished.get(today) ?? []).map((t) => t.title).join("; ") || "nothing yet"}`,
      `- plan: ${b.total ? `${b.done.length}/${b.total} blocks done${b.missed.length ? `; missed ${b.missed.map((x) => `${x.start} ${x.title}`).join(", ")}` : ""}` : "no plan"}`,
    ].join("\n"),
  );

  // The last six days, one short paragraph each.
  const week: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const d = addDays(today, -i);
    const fin = finished.get(d) ?? [];
    const bd = blocksOf(d);
    const jd = readJournal(d).entries.filter((e) => e.source !== "buddy");
    const r = recap(d);
    if (!fin.length && !bd.total && !jd.length) continue;
    week.push(
      `${d}: ${fin.length ? `finished ${fin.slice(0, 6).map((t) => t.title).join("; ")}${fin.length > 6 ? ` (+${fin.length - 6})` : ""}` : "finished nothing"}` +
        `${bd.total ? ` · ${bd.done.length}/${bd.total} blocks${bd.missed.length ? `, skipped ${bd.missed.slice(0, 3).map((x) => x.title).join(", ")}` : ""}` : ""}` +
        `${r.score !== undefined ? ` · score ${r.score}` : ""}${jd.length ? ` · journal: ${clip(one(jd.map((e) => e.text).join(" ")), 220)}` : ""}`,
    );
  }
  out.push(`THIS WEEK:\n${week.join("\n") || "no record"}`);

  // The month, by goal: what got done for each, and what is still open for it.
  const monthStart = addDays(today, -30);
  const month = [...finished.entries()].filter(([d]) => d >= monthStart && d < today).flatMap(([, ts]) => ts);
  const lines = [...goals.map((g) => g.id), undefined].map((gid) => {
    const fin = month.filter((t) => (t.goalId ?? undefined) === gid);
    const open = all.filter((t) => !t.done && (t.goalId ?? undefined) === gid);
    if (!fin.length && !open.length) return "";
    const name = gid ? goalName.get(gid) ?? gid : "no goal";
    // Open work is counted, not listed: the planner's task list says what's on today, and naming old
    // backlog here would pull it back into the day.
    return `${name}: ${fin.length} done (${fin.slice(-5).map((t) => t.title).join("; ") || "—"}); ${open.length} open (${open.filter((t) => effortOf(t) === "deep").length} deep)`;
  });
  out.push(`THIS MONTH BY GOAL:\n${lines.filter(Boolean).join("\n") || "no record"}`);

  // What's coming: deadlines in the next two weeks.
  const until = addDays(today, 14);
  const ahead = all
    .filter((t) => !t.done && t.due && t.due.slice(0, 10) <= until)
    .sort((a, c) => (a.due ?? "").localeCompare(c.due ?? ""))
    .slice(0, 12)
    .map((t) => `${t.due!.slice(0, 10) < today ? "OVERDUE" : t.due} ${t.title} [${effortOf(t)}, ${t.estimateMin}m]`);
  out.push(`DEADLINES AHEAD:\n${ahead.join("\n") || "none"}`);

  const text = out.join("\n\n");
  return clip(text, opts.maxChars ?? 7000);
}
