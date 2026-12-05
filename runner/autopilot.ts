import { autopilotEnabled, markStep, readAutopilot, runEvening, runMidday, runMorning, syncCalendar, type Step, type StepLog } from "../lib/autopilot";
import { coachNow } from "../lib/coach";
import { notify } from "./notify";
import { perTenant, tenantId } from "../lib/tenant";

// Autopilot, runner side (v5.1): runs each step once a day at its time (or up to 3 hours later if the
// runner was down or Sol failed — 3 tries, 15 minutes apart), in the background, and pushes what it did
// with a link to undo it. The Day assistant's briefing for that slot waits until the step is done.

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "autopilot:", ...a);
const logFor = (...a: unknown[]) => log(`[${tenantId()}]`, ...a);
const AT: Record<Step, () => string> = {
  morning: () => process.env.AUTOPILOT_MORNING_AT ?? process.env.BRIEF_MORNING_AT ?? "07:30",
  midday: () => process.env.AUTOPILOT_MIDDAY_AT ?? process.env.BRIEF_MIDDAY_AT ?? "13:00",
  evening: () => process.env.AUTOPILOT_EVENING_AT ?? "21:20",
};
const RUN: Record<Step, () => Promise<StepLog> | StepLog> = { morning: runMorning, midday: runMidday, evening: runEvening };
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// One copy per account (the runner runs every user's jobs in turn).
const st = perTenant(() => ({ tries: new Map<string, { n: number; last: number }>(), running: false, since: 0 }));
// Sol gets 8 minutes; a step still "running" after 25 has hung — let go so the next step can run.
const STUCK_MS = 25 * 60_000;

const PUSH: Record<Step, (l: StepLog) => { title: string; body: string } | null> = {
  morning: (l) => (l.skipped ? null : { title: `Your day is planned: ${l.blocks ?? 0} blocks`, body: `${l.summary.slice(0, 120)} — tap to see it or undo.` }),
  midday: (l) => (l.skipped ? null : { title: `Afternoon re-planned: ${l.blocks ?? 0} blocks`, body: `${l.summary.slice(0, 120)} — tap to see it or undo.` }),
  evening: (l) => (l.left ? { title: `${l.left} task${l.left > 1 ? "s" : ""} still open`, body: "Finish them, or pick which ones you can't do today and push them to tomorrow." } : null),
};

// A step is settled once it has a result that isn't waiting for a retry.
const settled = (l: StepLog | undefined) => !!l && !l.failed;

export function autopilotTick(minute: string) {
  if (st().running && Date.now() - st().since > STUCK_MS) {
    log(`account ${tenantId()}: a step hung for ${Math.round((Date.now() - st().since) / 60_000)} min — letting go`);
    st().running = false;
  }
  if (st().running || !autopilotEnabled()) return;
  const day = coachNow().day;
  const done = readAutopilot(day).steps;
  for (const step of ["morning", "midday", "evening"] as Step[]) {
    const late = toMin(minute) - toMin(AT[step]());
    const prev = done[step];
    if (late < 0 || settled(prev) && !prev?.calendarPending) continue;
    const key = `${day}:${step}`;
    const t = st().tries.get(key) ?? { n: 0, last: 0 };
    // Out of time or out of tries: record that it gave up, so the briefing goes ahead without it.
    if (late > 180 || t.n >= 3) {
      if (!settled(prev)) {
        const summary = prev?.summary || (late > 180 ? "Missed — the runner wasn't up in time." : "Gave up after 3 tries.");
        markStep(day, step, { ...(prev ?? { at: new Date().toISOString() }), summary, failed: false, skipped: prev?.skipped ?? "gave-up" });
        // He hears about it once, with the reason and a way to fix it, instead of finding an empty day.
        if (step !== "evening")
          void notify({
            key: `coach:autopilot-failed:${day}:${step}`,
            kind: "coach",
            title: step === "morning" ? "I couldn't plan your day" : "I couldn't re-plan your afternoon",
            body: summary,
            push: { title: step === "morning" ? "Your day isn't planned" : "Afternoon not re-planned", body: `${summary.slice(0, 120)} Tap to plan it yourself.` },
            href: "/calendar",
            priority: 3,
            expiresAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
          }).catch((e) => log("notify", e instanceof Error ? e.message : e));
      }
      else if (prev?.calendarPending) markStep(day, step, { ...prev, calendarPending: false });
      continue;
    }
    if (Date.now() - t.last < 15 * 60_000) continue;
    st().tries.set(key, { n: t.n + 1, last: Date.now() });
    st().running = true;
    const since = (st().since = Date.now());
    const release = () => {
      if (st().since === since) st().running = false;
    };
    // The plan is saved but the calendar write failed: only that is tried again.
    if (prev && settled(prev) && prev.calendarPending) {
      void syncCalendar(day)
        .then((err) => (err ? log(step, "calendar still failing", err) : markStep(day, step, { ...prev, calendarPending: false, error: undefined })))
        .finally(release);
      return;
    }
    // Inside .then, so a step that throws synchronously still releases `running`.
    void Promise.resolve()
      .then(() => RUN[step]())
      .then(async (l) => {
        logFor(step, l.skipped ? `skipped (${l.skipped})` : l.error ? `error: ${l.error}` : l.summary);
        const p = l.failed ? null : PUSH[step](l);
        if (p)
          await notify({
            key: `coach:autopilot:${day}:${step}`,
            kind: "coach",
            title: p.title,
            body: p.body,
            push: p,
            href: step === "evening" ? "/calendar#push" : `/calendar?autopilot=${step}#autopilot`,
            priority: 2,
            expiresAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
          });
      })
      .catch((e) => log(step, e instanceof Error ? e.message : e))
      .finally(release);
    return;
  }
}

// The briefing for a slot waits for that slot's Autopilot step (when Autopilot is on).
export const stepSettled = (day: string, step: Step) => !autopilotEnabled() || settled(readAutopilot(day).steps[step]);
