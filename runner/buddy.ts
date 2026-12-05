import { readProfile, refreshProfile } from "../lib/buddy";
import { coachNow } from "../lib/coach";
import { dueCommitments, markFollowedUp } from "../lib/commitments";
import { journalWritten, mirrorAll } from "../lib/journal";
import { notify } from "./notify";
import { perTenant } from "../lib/tenant";

// The Buddy, runner side (v5.1):
// - 21:00 every day: "How was your day?" — a push that opens the journal (text or voice). If nothing
//   is written by 22:30, one gentler nudge.
// - 03:30: Sol rewrites the Buddy's profile of Lind from the last day's journal, chats and scores.

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "buddy:", ...a);
const JOURNAL_AT = () => process.env.JOURNAL_AT ?? "21:00";
const JOURNAL_NUDGE_AT = () => process.env.JOURNAL_NUDGE_AT ?? "22:30";
const PROFILE_AT = () => process.env.BUDDY_PROFILE_AT ?? "03:30";
const FOLLOWUP_AT = () => process.env.BUDDY_FOLLOWUP_AT ?? "18:00";
// One copy per account (the runner runs every user's jobs in turn).
const st = perTenant(() => ({ profiling: false }));

export async function buddyTick(minute: string) {
  const day = coachNow().day;
  const wrote = journalWritten(day);

  if (minute === JOURNAL_AT() && !wrote)
    await notify({
      key: `coach:journal:${day}`,
      kind: "coach",
      title: "How was your day?",
      body: "Tell your Buddy in a minute — type it or just talk. It's how tomorrow gets better.",
      push: { title: "How was your day?", body: "Tap and tell me — 30 seconds of voice is enough." },
      href: "/buddy?journal=1",
      priority: 3,
      expiresAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
    });

  if (minute === JOURNAL_NUDGE_AT() && !wrote)
    await notify({
      key: `coach:journal-nudge:${day}`,
      kind: "coach",
      title: "Two lines before bed?",
      body: "What went well, what didn't. That's it.",
      push: { title: "Two lines before bed?", body: "What went well, what didn't. Tap to say it." },
      href: "/buddy?journal=1",
      priority: 2,
      expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
    });

  // Nightly profile, once a night.
  if (minute === PROFILE_AT() && !st().profiling) {
    mirrorAll(); // days the vault missed
    // Every night (one Sol call): the journal, the conversations and the scores all feed it.
    const last = readProfile().at ?? "";
    if (last && Date.now() - Date.parse(last) < 20 * 3600_000) return;
    st().profiling = true;
    void refreshProfile(day)
      .then((ok) => log(ok ? "profile updated" : "profile: no model answered"))
      .catch((e) => log("profile", e instanceof Error ? e.message : e))
      .finally(() => (st().profiling = false));
  }

  // 2026-12-05: what he told the Buddy he'd do, once it's due: one follow-up each, in the evening.
  if (minute === FOLLOWUP_AT())
    for (const c of dueCommitments(day).slice(0, 3)) {
      markFollowedUp(c.id, day);
      await notify({
        key: `buddy:followup:${c.id}`,
        kind: "coach",
        title: c.by === day ? "Today's the day you said" : "You said you'd do this",
        body: `“${c.text}” — did it happen? Tell me either way.`,
        push: { title: c.by === day ? "Today's the day you said" : "Did this happen?", body: c.text.slice(0, 140) },
        href: "/buddy",
        priority: 2,
        expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
      }).catch(() => null);
    }
}
