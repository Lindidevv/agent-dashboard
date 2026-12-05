import { keptStreak, mirror, mirrorText } from "../lib/accountability";
import { addDays } from "../lib/calendar";
import { buildRecap, clockNow, coachNow, coachTz, goalProgress, readRecap, saveRecap, zonedMs } from "../lib/coach";
import { coachMoments } from "../lib/coach-moments";
import { tally } from "../lib/day-tally";
import { groqJSON } from "../lib/groq";
import { readPush, writePush } from "../lib/goggins";
import { activeBlocks, readPlan } from "../lib/plan-store";
import { assistantTick, eveningNote } from "./assistant";
import { autopilotTick, stepSettled } from "./autopilot";
import { buddyTick } from "./buddy";
import { notify, retryUnsent, sweepNotices } from "./notify";
import { perTenant, tenantId } from "../lib/tenant";

// The Coach, runner side (Lind chose "Coach", 2026-10-31): a push when a block starts, a nudge when
// it hasn't been started 10 minutes in, a halfway check-in on long blocks, "done?" at the end, a
// plan reminder at 07:30 when there's no plan, and the 21:30 recap scored against his goals.
// Every push opens /focus on that block, where one tap starts, finishes, shrinks or moves it.
// Missed sessions stay in the record. Only explicit rescheduling creates a new reservation.

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "coach:", ...a);
// The morning briefing goes out at 07:30; this nudge only comes if there's still no plan after it.
const PLAN_REMINDER = () => process.env.COACH_PLAN_AT ?? "08:15";
const RECAP_AT = () => process.env.COACH_RECAP_AT ?? "21:30";
const PUSH_AT = () => process.env.GOGGINS_AT ?? "07:40";
// One copy per account (the runner runs every user's jobs in turn).
const st = perTenant(() => ({ pushTried: new Map<string, number>(), lastMinute: "", busy: false, busySince: 0, pushing: false }));
// A run that never finishes (a request that hangs) used to keep `busy` set forever: from 2026-12-01 the
// owner's coach, Autopilot and briefings all stopped while other accounts went on. Past this, let go.
const STUCK_MS = 20 * 60_000;

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

export function coachTick() {
  if (process.env.COACH_ENABLED === "0") return;
  if (st().busy && Date.now() - st().busySince > STUCK_MS) {
    log(`account ${tenantId()}: the last run hung for ${Math.round((Date.now() - st().busySince) / 60_000)} min — starting fresh`);
    st().busy = false;
  }
  if (st().busy) return;
  const tz = coachTz();
  const minute = clockNow(tz);
  if (minute === st().lastMinute) return;
  st().lastMinute = minute;
  st().busy = true;
  const since = (st().busySince = Date.now());
  void run(tz, minute)
    .catch((e) => log(tenantId(), e instanceof Error ? e.message : e))
    .finally(() => {
      if (st().busySince === since) st().busy = false;
    });
}

async function morningPush(day: string) {
  try {
    const p = await writePush(day);
    await notify({
      key: `coach:goggins:${day}`,
      kind: "coach",
      title: p.title,
      body: p.text.slice(0, 280),
      push: { title: p.title, body: `${p.text.replace(/\s+/g, " ").slice(0, 150)}…` },
      href: "/mirror#push",
      priority: 3,
      expiresAt: new Date(Date.now() + 10 * 3600_000).toISOString(),
    });
    log("push", day, p.model);
  } catch (e) {
    log("push failed", e instanceof Error ? e.message : e);
  }
}

async function run(tz: string, minute: string) {
  sweepNotices();
  const now = coachNow();
  const day = now.day;
  const plan = readPlan(day);
  const blocks = activeBlocks(plan).map((b) => ({ ...b, startMs: zonedMs(day, b.start, tz), endMs: zonedMs(day, b.end, tz) }));
  const goals = new Map(goalProgress().map((g) => [g.goal.id, g]));

  for (const m of coachMoments(blocks, Date.now())) {
    const b = m.block as (typeof blocks)[number];
    const g = b.goalId ? goals.get(b.goalId) : undefined;
    const serves = g ? ` · ${g.goal.title}` : "";
    const text = {
      start: { title: `Now: ${b.title}`, body: g ? `You said ${b.start}. "${g.goal.title}" is at ${fmtMin(g.weekMin)} of ${fmtMin(g.targetMin)} this week. Start — not in five minutes, now.` : `You said ${b.start}–${b.end}. The clock is running. Start now.` },
      nudge: { title: `10 minutes late: ${b.title}`, body: "Every minute you wait is one you lied to yourself about. Start it now, shrink it to 25, or move it — decide." },
      checkin: { title: `Halfway${serves}`, body: `"${b.title}" — honestly: on track, stuck, or distracted?` },
      end: { title: `Time's up: ${b.title}`, body: "Did you finish what you said you'd finish? Tick it — or take 15 more and earn it." },
    }[m.kind];
    const sent = await notify({
      key: m.key,
      kind: "coach",
      title: text.title,
      body: text.body,
      push: text,
      href: `/focus?block=${encodeURIComponent(b.id)}${m.kind === "checkin" ? "&checkin=1" : ""}`,
      priority: 2,
      expiresAt: new Date(b.endMs + 30 * 60_000).toISOString(),
    });
    if (sent) log(m.kind, b.id);
  }

  // The morning push, once Autopilot's morning step has settled (or by 09:00 regardless). It runs on its
  // own: writing it can take a slow model a while, and the rest of the minute (Autopilot, the assistant,
  // Buddy, reminders) must not wait for it.
  if (!st().pushing && minute >= PUSH_AT() && minute < "12:00" && !readPush(day) && (stepSettled(day, "morning") || minute >= "09:00")) {
    const tries = st().pushTried.get(day) ?? 0;
    if (tries < 3 && (tries === 0 || minute.endsWith("0"))) {
      st().pushTried.set(day, tries + 1);
      const mine = st();
      mine.pushing = true;
      void morningPush(day).finally(() => {
        mine.pushing = false;
      });
    }
  }

  await retryUnsent().catch((e) => log("retry", e instanceof Error ? e.message : e));
  autopilotTick(minute);
  await assistantTick(minute).catch((e) => log("assistant", e instanceof Error ? e.message : e));
  await buddyTick(minute).catch((e) => log("buddy", e instanceof Error ? e.message : e));

  // Still nothing planned after the morning briefing: one reminder.
  if (minute === PLAN_REMINDER() && !now.planned) {
    const top = [...goals.values()].filter((g) => g.goal.horizon !== "long").slice(0, 2);
    await notify({
      key: `coach:plan:${day}`,
      kind: "coach",
      title: "Plan your day — 2 minutes",
      body: top.length ? `Goals waiting: ${top.map((g) => g.goal.title).join(", ")}.` : "Set a goal or two, then plan the day.",
      push: { title: "Plan your day", body: "Two minutes now saves the whole day. Tap to plan." },
      href: "/calendar",
      priority: 3,
      expiresAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
    });
  }

  // Work ticked after the recap was written still counts: refresh it quietly until midnight.
  const old = readRecap(day);
  if (old && plan && plan.updatedAt > old.createdAt) {
    const r = withMirror(buildRecap(day));
    r.note = old.note;
    saveRecap(r);
  }

  // 21:30: the recap, once.
  if (minute >= RECAP_AT() && !old && now.planned) {
    const r = withMirror(buildRecap(day));
    const tomorrow = activeBlocks(readPlan(addDays(day, 1))).length;
    // Sol's evening review (written at 21:25) is the note when it's there; Groq writes a short one if not.
    const sol = eveningNote(day);
    const out = sol ? { note: sol } : await groqJSON<{ note: string }>(
      `You are Lind's coach in Goggins mode: the accountability mirror. Write his evening recap in 3-4 short sentences, no cushion and no cruelty: what he said he'd do vs what he did — name the missed and late blocks with their times — whether the streak lives, and the one thing he does differently tomorrow morning. Never quote anyone. Return JSON {"note": string}.`,
      `${mirrorText(mirror(day))}\n\n${JSON.stringify({ score: r.score, streak: r.streak, done: `${tally(day).done} of ${tally(day).total} things on his day (habits, tasks, blocks)`, goals: r.goals, checkins: r.moods, tomorrowPlanned: tomorrow })}`,
      0.4,
      { maxTokens: 300 },
    ).catch(() => null);
    r.note = out?.note?.trim() || undefined;
    saveRecap(r);
    await notify({
      key: `coach:recap:${day}`,
      kind: "coach",
      title: `Mirror: ${r.kept ? "day kept" : "day not kept"} · ${r.score}/100`,
      body: r.note ?? `${tally(day).done} of ${tally(day).total} things done, ${r.missed ?? 0} blocks missed.`,
      push: { title: `Mirror: ${r.kept ? `kept — ${r.streak}-day streak` : `not kept — ${r.missed ?? 0} missed`}`, body: `${tally(day).done} of ${tally(day).total} things done · ${r.missed ?? 0} blocks missed. Face it and answer for it.` },
      href: `/mirror`,
      priority: 3,
      expiresAt: new Date(Date.now() + 14 * 3600_000).toISOString(),
    });
    log("recap", day, r.score);
  }
}

// The recap with the mirror's numbers and the streak (kept days, today included once it's over).
function withMirror(r: ReturnType<typeof buildRecap>) {
  const m = mirror(r.day);
  const s = keptStreak(r.day);
  return { ...r, onTimeRate: m.onTimeRate, missed: m.missed + m.notStarted, kept: m.kept, streak: s.days };
}
