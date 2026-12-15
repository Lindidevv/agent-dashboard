import { keptStreak, mirror } from "../lib/accountability";
import { buildRecap, clockNow, coachNow, coachTz, goalProgress, readRecap, saveRecap, zonedMs } from "../lib/coach";
import { coachMoments } from "../lib/coach-moments";
import { activeBlocks, readPlan } from "../lib/plan-store";
import { assistantTick } from "./assistant";
import { autopilotTick } from "./autopilot";
import { buddyTick } from "./buddy";
import { notify, retryUnsent, sweepNotices } from "./notify";
import { isOwner, perTenant, tenantId } from "../lib/tenant";

// Only the start and end of a block can interrupt focus. Reviews are available on demand.
const log = (...a: unknown[]) => console.log(new Date().toISOString(), "coach:", ...a);
// The morning briefing goes out at 07:30; this nudge only comes if there's still no plan after it.
const PLAN_REMINDER = () => process.env.COACH_PLAN_AT ?? "08:15";
const RECAP_AT = () => process.env.COACH_RECAP_AT ?? "21:30";
// One copy per account (the runner runs every user's jobs in turn).
const st = perTenant(() => ({ lastMinute: "", busy: false, busySince: 0 }));
// A run that never finishes (a request that hangs) used to keep `busy` set forever: from 2026-12-01 the
// owner's coach, Autopilot and briefings all stopped while other accounts went on. Past this, let go.
const STUCK_MS = 20 * 60_000;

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

async function run(tz: string, minute: string) {
  sweepNotices();
  const now = coachNow();
  const day = now.day;
  const plan = readPlan(day);
  const blocks = activeBlocks(plan).map((b) => ({ ...b, startMs: zonedMs(day, b.start, tz), endMs: zonedMs(day, b.end, tz) }));
  const goals = new Map(goalProgress().map((g) => [g.goal.id, g]));

  for (const m of coachMoments(blocks, Date.now())) {
    const b = m.block as (typeof blocks)[number];
    const text = m.kind === "start"
      ? { title: b.title, body: `${b.start} to ${b.end}. Start when ready or choose another time.` }
      : { title: b.title, body: "Your block has ended. Mark it done or adjust the plan." };
    const sent = await notify({
      key: m.key,
      kind: "coach",
      title: text.title,
      body: text.body,
      push: text,
      href: `/focus?block=${encodeURIComponent(b.id)}`,
      priority: 2,
      expiresAt: new Date(b.endMs + 30 * 60_000).toISOString(),
    });
    if (sent) log(m.kind, b.id);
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

  // No lock-screen verdicts or AI reviews. Update statistics silently instead.
  const old = readRecap(day);
  if (old ? plan && plan.updatedAt > old.createdAt : minute >= RECAP_AT() && now.planned) {
    const recap = buildRecap(day);
    saveRecap(isOwner() ? withMirror(recap) : recap);
  }
}

// The recap with the mirror's numbers and the streak (kept days, today included once it's over).
function withMirror(r: ReturnType<typeof buildRecap>) {
  const m = mirror(r.day);
  const s = keptStreak(r.day);
  return { ...r, onTimeRate: m.onTimeRate, missed: m.missed + m.notStarted, kept: m.kept, streak: s.days };
}
