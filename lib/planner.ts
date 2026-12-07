import fs from "node:fs";
import path from "node:path";
import { addDays, agenda, dayString, type CalEvent, type PlanBlock, calendarReadable } from "./calendar";
import { patterns, staleGoals } from "./accountability";
import { activeGoals, type Goal } from "./goals";
import { lifeContext } from "./life";
import { recallMemory } from "./memory";
import { goalProgress } from "./coach";
import { groqJSON } from "./groq";
import { solJSON, solLabel } from "./sol";
import { readPlan } from "./plan-store";
import { draftSchedule, eventOnDay, focusWindow, freePlanningSlots, minuteOf, planRevision, protectedPlanBlocks, rankPlanningTasks, timesOf, toHHMM } from "./planner-schedule";
import { openTasks, ticktickConnected } from "./ticktick";
import { completeInTickTick } from "./todo-actions";
import { importImportantMailTasks } from "./mail-actions";
import { agendaTasks, effortOf, importTickTick, listTodos, remainingMin, todosFor, type Todo } from "./todos";
import { workTimeline } from "./timeline";
import { personalize, userTz, vaultDir } from "./tenant";

// "Plan my day": fixed calendar events + open dashboard tasks + the vault's Daily Agenda priorities +
// whatever Lind says → time blocks in the free gaps. Nothing is written until he applies the plan
// (Google Calendar blocks + a plan note in the Obsidian vault).

const DAY_START = () => process.env.PLAN_DAY_START ?? "08:00";
const DAY_END = () => process.env.PLAN_DAY_END ?? "23:00";

export type Today = {
  tz: string;
  today: string;
  events: CalEvent[]; // today only
  tomorrow: CalEvent[];
  todos: ReturnType<typeof todosFor>; // dashboard tasks (TickTick's open ones imported into them)
  priorities: string[];
  goals: Goal[];
  errors: string[];
  calendarUnverified?: boolean;
  skippedCalendars?: string[]; // extra accounts whose sign-in expired: planned around without them
};

const clock = (tz: string, d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

// "Top Priorities" from the nightly Daily Agenda note, as plain one-liners.
function vaultPriorities(): string[] {
  try {
    const md = fs.readFileSync(path.join(vaultDir(), "100 - Me", "Daily Agenda.md"), "utf8");
    const section = md.split(/^## /m).find((s) => /^Top Priorities/i.test(s)) ?? "";
    return section
      .split("\n")
      .filter((l) => /^\s*(\d+\.|[-*])\s+/.test(l))
      .map((l) => l.replace(/^\s*(\d+\.|[-*])\s+/, "").replace(/\*\*/g, "").replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2").trim())
      .map((l) => (l.length > 160 ? `${l.slice(0, 157)}…` : l))
      .slice(0, 5);
  } catch {
    return [];
  }
}

export async function today({ verifyCalendar = false }: { verifyCalendar?: boolean } = {}): Promise<Today> {
  const errors: string[] = [];
  let tz = userTz();
  let day = dayString(tz);
  let calendarUnverified = false;
  let events: CalEvent[] = [];
  let tomorrow: CalEvent[] = [];
  let skippedCalendars: string[] = [];
  // Google and TickTick are asked at the same time (they used to wait on each other).
  const [cal, tick] = await Promise.allSettled([
    calendarReadable() ? agenda(2, { strict: verifyCalendar }) : Promise.resolve(null),
    ticktickConnected() ? openTasks(tz, day) : Promise.resolve(null),
  ]);
  if (cal.status === "fulfilled" && cal.value) {
    const a = cal.value;
    tz = a.tz;
    day = a.today;
    events = a.events.filter((e) => eventOnDay(e, day, tz));
    tomorrow = a.events.filter((e) => eventOnDay(e, addDays(day, 1), tz));
    skippedCalendars = a.skipped ?? [];
    if (skippedCalendars.length) errors.push(`Calendar of ${skippedCalendars.join(", ")} not read: its Google sign-in expired (run google-auth --add again).`);
  } else if (cal.status === "rejected") {
    calendarUnverified = true;
    errors.push(cal.reason instanceof Error ? cal.reason.message : String(cal.reason));
  }
  if (tick.status === "fulfilled" && tick.value) {
    try {
      const tt = tick.value;
      importTickTick([...tt.overdue, ...tt.today, ...tt.inbox], day, tz);
      // Tasks ticked here whose TickTick completion failed earlier: tried again behind the page.
      const pending = listTodos().filter((x) => x.done && x.ticktick?.pending).slice(0, 5);
      if (pending.length) void (async () => { for (const x of pending) await completeInTickTick(x).catch(() => {}); })();
    } catch (err) {
      errors.push(`TickTick: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (tick.status === "rejected") {
    errors.push(`TickTick: ${tick.reason instanceof Error ? tick.reason.message : String(tick.reason)}`);
  }
  // Emails that ask Lind to do something become tasks (read by the runner, added here once each).
  try {
    importImportantMailTasks(day);
  } catch (err) {
    errors.push(`Email tasks: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { tz, today: day, events, tomorrow, todos: todosFor(day), priorities: vaultPriorities(), goals: activeGoals(), errors, calendarUnverified, skippedCalendars };
}

// Gaps between now (or the start of the day) and the end of the day, around timed events.
export function freeSlots(t: Pick<Today, "today" | "tz" | "events">, now = new Date(), extraBusy: { s: number; e: number }[] = []): { start: number; end: number }[] {
  return freePlanningSlots(t, now, extraBusy.map((b) => ({ start: b.s, end: b.e })), DAY_START(), DAY_END());
}

// opts.keep: blocks that stay as they are (done or running) — their time isn't free and they come back
// unchanged, so a re-plan never touches what's already happened. opts.useSol: plan with Sol (gpt-6.2-sol)
// (Autopilot) instead of Groq; Groq is the fallback.
// What the planner learns from (v5.2): two weeks of said-vs-did, goals left idle, and what his memory
// says about each goal (so a block's title can name the real next step).
export async function learned(day: string, goals: Goal[]): Promise<string[]> {
  const p = patterns(day);
  const idle = staleGoals(day);
  const notes = await Promise.all(
    goals.slice(0, 4).map(async (g) => {
      const hits = await recallMemory(`${g.title} ${g.next ?? ""}`, 2).catch(() => []);
      return hits.length ? `- ${g.title}: ${hits.map((h) => `(${h.at}) ${h.text.slice(0, 240)}`).join(" / ")}` : "";
    }),
  );
  return [
    lifeContext(day),
    ...(p.lines.length ? [`His real pace (last 2 weeks of blocks):\n${p.lines.map((l) => `- ${l}`).join("\n")}`] : []),
    ...(idle.length ? [`Goals with no work lately: ${idle.map((g) => `${g.id} (${g.idleDays === null ? "never" : `${g.idleDays} days`})`).join(", ")}`] : []),
    ...(notes.some(Boolean) ? [`From his memory about the goals:\n${notes.filter(Boolean).join("\n")}`] : []),
  ];
}

// Why a plan came back with nothing new: the Autopilot tells these apart instead of calling every one "planned".
export type PlanReason = "calendar-unverified" | "no-free-time" | "nothing-new";

export async function planDay(note: string, opts: { useSol?: boolean; keep?: PlanBlock[]; skipMissedToday?: boolean } = {}): Promise<{ blocks: PlanBlock[]; summary: string; day: string; tz: string; model: string; baseRevision: string; reason?: PlanReason; left?: number }> {
  const t = await today({ verifyCalendar: true });
  const now = new Date();
  const current = readPlan(t.today);
  const baseRevision = planRevision(current);
  const meta = { day: t.today, tz: t.tz, baseRevision };
  const keep = opts.keep ?? protectedPlanBlocks(current, now, t.tz);
  const existing = opts.keep ?? []; // manual preview lists proposed work, not the protected history
  if (t.calendarUnverified) return { ...meta, blocks: existing, summary: "Calendar appointments could not be verified. No new blocks were proposed.", model: "—", reason: "calendar-unverified" };
  const busy = keep.map((b) => { const times = timesOf(b); return { s: times.start, e: times.end }; });
  const slots = freeSlots(t, now, busy);
  if (!slots.length) return { ...meta, blocks: existing, summary: "No free time left today.", model: "—", reason: "no-free-time" };
  // A task can have an old deadline and still be intentionally moved into today. Truly old items
  // stay in backlog until selected, instead of taking a slot every morning.
  const tasksAt = (todos: ReturnType<typeof todosFor>, at: Date): Todo[] => {
    const missed = opts.skipMissedToday
      ? new Set((readPlan(t.today)?.blocks ?? []).filter((b) =>
        (b.status === "planned" || b.status === "dropped") && !b.startedAt && minuteOf(b.end) <= minuteOf(clock(t.tz, at))
      ).map((b) => b.taskId))
      : new Set<string | undefined>();
    const active = agendaTasks(t.today, todos);
    return rankPlanningTasks(active.filter((x) => !missed.has(x.id)), t.today);
  };
  const taskList = tasksAt(t.todos, now);
  const pri = { 3: "high", 2: "medium", 1: "low", 0: "none" } as const;
  const dueOf = (x: Todo) => (!x.due ? "no deadline" : x.due.slice(0, 10) < t.today ? "overdue" : x.due.includes("T") ? `due ${x.due.slice(11)}` : x.due.slice(0, 10) === t.today ? "due today" : `due ${x.due}`);
  // How far behind each goal is this week, so the plan gives time where it's missing.
  const progress = new Map(goalProgress().map((p) => [p.goal.id, p]));
  const weekly = (id: string) => {
    const p = progress.get(id);
    if (!p) return "—";
    return `${p.weekMin} of ${p.targetMin} min done, ${Math.max(0, p.targetMin - p.weekMin)} min still to find this week`;
  };
  const context = [
    `Today: ${t.today} (${t.tz}). Now: ${clock(t.tz, new Date())}.`,
    `Free slots (only schedule inside these): ${slots.map((s) => `${toHHMM(s.start)}-${toHHMM(s.end)}`).join(", ")}`,
    `Fixed events: ${t.events.filter((e) => !e.allDay && !e.planned).map((e) => `${clock(t.tz, new Date(e.start))}-${clock(t.tz, new Date(e.end))} ${e.title}`).join("; ") || "none"}`,
    `All-day: ${t.events.filter((e) => e.allDay).map((e) => e.title).join("; ") || "none"}`,
    `Focus window (best hours for deep work): ${toHHMM(focusWindow().start)}-${toHHMM(focusWindow().end)}`,
    `Open tasks (id | priority | deadline | minutes of work left | effort | goal | title):\n${taskList.slice(0, 30).map((x) => `${x.id} | ${pri[x.priority]} | ${dueOf(x)} | ${remainingMin(x)} | ${effortOf(x)} | ${x.goalId ?? "—"} |${x.source === "mentor" ? "[MENTOR ORDER] " : ""}${x.title}${x.subtasks.length ? ` (steps left: ${x.subtasks.filter((st) => !st.done).map((st) => st.title).join("; ")})` : ""}`).join("\n") || "none"}`,
    `Standing priorities from the vault: ${t.priorities.join(" / ") || "none"}`,
    ...(t.goals[0] ? [`MAIN GOAL — the day is built around it: ${t.goals[0].title}${t.goals[0].why ? ` (why: ${t.goals[0].why})` : ""}. Next action: ${t.goals[0].next || "choose one"}.`] : []),
    `Active goals from the vault (id | horizon | next action | why | due | this week so far):\n${t.goals.map((g) => `${g.id} | ${g.horizon} | ${g.title} → ${g.next || "choose the next action"} | ${g.why || "—"} | ${g.due ?? "no date"} | ${weekly(g.id)}`).join("\n") || "none"}`,
    ...(await learned(t.today, t.goals).catch(() => [])),
    ...(keep.length ? [`Already on the plan and staying (don't schedule over these): ${keep.map((k) => `${k.start}-${k.end} ${k.title}`).join("; ")}`] : []),
    `His work timeline (what he did today, this week, this month, and what's due) — use it to judge what matters most now and what has been neglected:\n${workTimeline(t.today, { now })}`,
    `What Lind says about today: ${note || "(nothing — plan from the list)"}`,
  ].join("\n\n");
  type Out = { blocks: { start: string; end: string; title: string; kind: string; taskId?: string | null; goalId?: string | null }[]; summary: string };
  const SYSTEM = personalize(`You plan Lind's day into time blocks.
Return JSON: {"summary": string, "blocks": [{"start": "HH:MM", "end": "HH:MM", "title": string, "kind": "task"|"focus"|"break"|"routine", "taskId": string|null, "goalId": string|null}]}.
- Only inside the free slots, never overlapping each other. Blocks in 15-minute steps.
- Where Lind says he is right now overrides everything: never book work his stage doesn't allow yet (no selling or outreach for something that isn't live). Use what he's been saying this week to name blocks after the real next step.
- Protect today's deadlines first. Then fit [MENTOR ORDER] and high-priority tasks, sized to their remaining minutes.
- The MAIN GOAL gets the day's first and best deep-work block, titled with the concrete step for today. Where a task serves a goal, say so by its goalId; the summary names how today moves the main goal forward.
- Each task's "minutes of work left" is how long it takes: block exactly that. Every open task gets its own block when it fits.
- Size blocks by effort. "deep" tasks need real focus: sessions of 60–120 min (split longer work into sessions with a 15 min break between), placed in the focus window first, never in a gap under 45 min. "light" tasks get at most 45 min each and go into the short gaps and the afternoon, so the long stretches stay free for deep work.
- Rank with the timeline: a deadline soon, a promise to someone, a goal that got no work this week, or something he keeps skipping ranks above work that is going fine.
- Goals first: each active goal's next action gets a "focus" block long enough to make real progress (45–120 min) before generic tasks, unless Lind's note says otherwise. Goals furthest behind their weekly target get the earliest and longest block; the hardest goal block goes in the morning.
- Treat only the tasks supplied as available. Then fit the standing priorities as deep "focus" blocks (60–120 min).
- The point is finishing the day's list: if everything can't fit, schedule the most important and say in the summary which tasks won't fit.
- Give every task its own linked block; never group different task IDs into an unlinked admin block. Reuse the same taskId for multiple sessions of one task. A 10–15 min break after ~2h of work, and a meal around 13:00 and 19:30 if free.
- Appointments are fixed events and never become tasks or get duplicated in the plan. Breaks and routines are not tasks. Planning or finishing a time block does not complete its task.
- taskId: the id from the list when a block is for one task, else null. goalId: the id of the active goal when the block serves it, else null. Never invent ids.
- Plan for the Lind in "His real pace": if he starts mornings late, don't put the hardest block first thing; if a kind of block overruns, make it longer; if something is usually skipped, make it smaller and earlier. A goal with no work lately MUST get a block today.
- Leave some slack; do not fill every minute. Titles short, in Lind's language.
- summary: one or two sentences: the shape of the day and what it does for the main goal.`, true);
  let model = "AI";
  let out: Partial<Out> | null = null;
  if (opts.useSol) {
    out = await solJSON<Out>(SYSTEM, context, 8 * 60_000).catch(() => null);
    model = solLabel();
  }
  if (!Array.isArray(out?.blocks) || !out.blocks.length) {
    out = await groqJSON<Out>(SYSTEM, context, 0.2, { timeoutMs: 9_000, signal: AbortSignal.timeout(24_000) }).catch(() => null);
    model = "AI";
  }
  // AI can take long enough for available slots to change. Validate against the actual clock when
  // it finishes, never the stale availability from the prompt.
  const asOf = new Date();
  const finishSlots = freeSlots(t, asOf, busy);
  if (!finishSlots.length) return { ...meta, blocks: existing, summary: "No free time left today.", model: "—", reason: "no-free-time" };
  const inProgress = new Set(current?.blocks.filter((b) => b.pinned || b.startedAt || b.status === "done" || b.status === "running").map((b) => b.id));
  // Old, unstarted reservations remain in history, but they did not do work on a task.
  const credited = opts.keep ? keep : keep.filter((b) => inProgress.has(b.blockId));
  const result = draftSchedule(t.today, finishSlots, tasksAt(todosFor(t.today), asOf), credited, new Set(t.goals.map((g) => g.id)), out?.blocks, t.goals);
  const base = result.fresh
    ? `${result.fresh} new block${result.fresh === 1 ? "" : "s"} around your existing commitments.`
    : "No new blocks fit today's plan.";
  const fallback = !result.ai && note.trim() ? " Your note was not applied; this draft uses saved tasks only." : "";
  const left = result.left.length
    ? ` Not fully scheduled: ${result.left.slice(0, 3).map((x) => x.title).join(", ")}${result.left.length > 3 ? ` (+${result.left.length - 3} more)` : ""}.`
    : "";
  const preserved = new Set(keep.map((b) => b.blockId));
  const blocks = opts.keep ? result.blocks : result.blocks.filter((b) => !preserved.has(b.blockId));
  const unseen = t.skippedCalendars?.length ? ` Not checked against ${t.skippedCalendars.join(", ")} (sign-in expired).` : "";
  return { ...meta, blocks, summary: base + fallback + left + unseen, model: result.ai ? model : "local fallback", left: result.left.length, ...(result.fresh ? {} : { reason: result.left.length ? "no-free-time" : "nothing-new" as PlanReason }) };
}

// The plan as a note in the vault (100 - Me/plans/YYYY-MM-DD.md), so it syncs to Obsidian and
// Memory can find it later. Returns false when the folder isn't writable yet.
export function writePlanNote(day: string, blocks: PlanBlock[], summary: string, note: string): boolean {
  const dir = path.join(vaultDir(), "100 - Me", "plans");
  const md = [
    "---",
    "tags: [me, plan]",
    `date: ${day}`,
    "source: agents.383ks.com",
    "---",
    "",
    `# Plan — ${day}`,
    "",
    ...(summary ? [`> ${summary}`, ""] : []),
    ...(note ? [`**What I said:** ${note}`, ""] : []),
    ...blocks.map((b) => `- [ ] ${b.start}–${b.end} ${b.title}${b.kind === "break" ? " _(break)_" : ""} #${b.blockId}${b.goalId ? ` #${b.goalId}` : ""}`),
    "",
  ].join("\n");
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${day}.md`), md);
    return true;
  } catch {
    return false;
  }
}
