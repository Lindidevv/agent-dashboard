import fs from "node:fs";
import path from "node:path";
import { mirror, mirrorText, patterns } from "./accountability";
import { ACTIONS_SPEC, cleanActions, dayContext, type AssistantAction } from "./assistant";
import { addDays } from "./calendar";
import { applyCommitments, commitmentsText, openCommitments } from "./commitments";
import { coachNow, readRecap } from "./coach";

import { discipline } from "./discipline";
import { activeGoalStepsText } from "./goal-bridge";
import { groqJSON } from "./groq";
import { moodWord, recentJournal } from "./journal";
import { readStage } from "./life";
import { recallMemory, recallText } from "./memory";
import { nemotron, nvidiaReady } from "./nvidia";
import { sol } from "./sol";
import { dataDir, isOwner } from "./tenant";
import { visionSummaryForContext } from "./vision";

// The Buddy (v5.1): one long conversation with someone who knows Lind — his goals, his days, his
// journal, how he works — and helps him reach what he's going for. Replies come from a fast model
// (Groq, then Nemotron); every night Sol rewrites data/buddy/profile.md ("what I know about Lind")
// from the journal, this thread and the recaps (runner/buddy.ts), and every reply reads it.

export type BuddyTurn = { role: "lind" | "buddy"; text: string; at: string; voice?: boolean; actions?: (AssistantAction & { label: string })[]; sources?: string[] };

const dir = () => path.join(dataDir(), "buddy");
const threadFile = () => path.join(dir(), "thread.json");
export const profileFile = () => path.join(dir(), "profile.md");

function writeAtomic(f: string, body: string) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.${process.pid}.tmp`, body);
  fs.renameSync(`${f}.${process.pid}.tmp`, f);
}

export function readThread(): BuddyTurn[] {
  try {
    const v = JSON.parse(fs.readFileSync(threadFile(), "utf8"));
    return Array.isArray(v) ? v.filter((t) => t?.text && (t.role === "lind" || t.role === "buddy")) : [];
  } catch {
    return [];
  }
}
export const appendThread = (...turns: BuddyTurn[]) => writeAtomic(threadFile(), JSON.stringify([...readThread(), ...turns].slice(-400)));

// A journal entry he deletes goes from the conversation too, so it leaves the memory graph with it.
export function forgetTurn(text: string) {
  writeAtomic(threadFile(), JSON.stringify(readThread().filter((t) => !(t.role === "lind" && t.text === text))));
}

export function readProfile(): { text: string; at?: string } {
  try {
    return { text: fs.readFileSync(profileFile(), "utf8"), at: fs.statSync(profileFile()).mtime.toISOString() };
  } catch {
    return { text: "" };
  }
}
export const saveProfile = (md: string) => writeAtomic(profileFile(), md.trim() + "\n");

export const BUDDY_VOICE = `You are Lind's Buddy: a close, honest friend and coach who knows his life. Lind is a first-year CS student in Pristina, Kosovo; he runs the @building.ai TikTok (200k followers), an AI agency and the 383 news site, and he's building toward passive income. You care about him reaching his goals AND being okay.
How you talk: like a friend texting — warm, direct, specific, a little playful; never generic self-help. Use what you know (his profile, vision board, goals, journal, today's plan) and say so ("you said on Tuesday…"). Connect today's work directly to his vision board and goals: name the exact next concrete move to reach them, and offer a one-tap action (plan_goal, add_task with goalId, schedule, or check_vision) when it helps him act right now. Ask one good question when it helps. When he's drifting, say it kindly and give the smallest next step. Celebrate real wins with the numbers. Reply in the language he writes in (Albanian or English).`;

function journalBlock(today: string): string {
  return (
    // What he told the Buddy is already in the conversation.
    recentJournal(today, 7)
      .map((j) => ({ ...j, entries: j.entries.filter((e) => e.source !== "buddy") }))
      .filter((j) => j.entries.length)
      .map((j) => `${j.day}:\n${j.entries.map((e) => `- ${e.mood ? `(${moodWord(e.mood)}) ` : ""}${e.text.replace(/\s+/g, " ").slice(0, 600)}`).join("\n")}`)
      .join("\n\n") || "(no journal entries this week)"
  );
}

function recapBlock(today: string): string {
  return (
    [1, 2, 3]
      .map((i) => readRecap(addDays(today, -i)))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => `${r.day}: ${r.score}/100, ${r.done}/${r.total} blocks, ${r.focusMin} focus min`)
      .join("\n") || "(no recaps)"
  );
}

const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const clipTo = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// The context every reply reads (2026-12-05), the same pack for Groq and Nemotron and capped so the
// fast model never gets a request too big to take, plus the plain list of what it drew on, shown
// under the reply so he can trust it or correct it.
export async function buddyContext(message: string, today: string, voice = false): Promise<{ user: string; sources: string[] }> {
  const { goalsBrief } = await import("./mentor"); // mentor → life → buddy: load it when used
  const goals = (() => {
    try {
      return goalsBrief(today);
    } catch {
      return { text: "", plans: [] as string[] };
    }
  })();
  const promises = openCommitments(today);
  const journal = journalBlock(today);
  const hits = await recallMemory(message, 4).catch(() => []);
  const profile = readProfile().text;
  const vision = visionSummaryForContext(today);
  const activeSteps = activeGoalStepsText(today);
  const fixed = [
    `Where he says he is right now, in his own words (this beats your notes):\n${clipTo(readStage().text || "(he hasn't written it yet)", 2000)}`,
    `What you know about Lind (your notes, updated nightly):\n${clipTo(profile || "(nothing yet — learn as you go)", 3200)}`,
    ...(vision.total ? [`His Vision Board (${vision.checked}/${vision.total} checked in today):\n${clipTo(vision.text, 1200)}`] : []),
    ...(activeSteps.count ? [`Active goals & what he needs to do today to reach them:\n${clipTo(activeSteps.text, 1800)}`] : []),
    `His goals as his mentor tracks them (locked plans, this week's numbers, today's orders). Use these numbers exactly; never compute new ones:\n${clipTo(goals.text || "(no locked plan yet)", 3800)}`,
    `Things he told you he'd do. Follow up on what's due or overdue — ask how it went, once, kindly; don't nag about the rest:\n${clipTo(commitmentsText(promises, today) || "(none open)", 1500)}`,
    `His journal, last 7 days:\n${clipTo(journal, 4200)}`,
    ...(isOwner() ? [
      `Recent day scores:\n${clipTo(recapBlock(today), 600)}`,
    ] : []),
    `Today, live:\n${clipTo(await dayContext({ includeVision: false, includeGoals: false }), 3500)}`,
    // v5.4: how locked in he is, from the record — read it before you answer how he's doing.
    ...(isOwner() ? [
      `Is he locked in? (from his blocks, habits, streak, goals and journal moods):\n${clipTo(discipline(today).lines.join("\n"), 1200)}`,
    ] : []),
    `From his memory (notes, chats, exports) about what he just said — cite it when it helps ("in your notes from…"):\n${clipTo(recallText(hits) || "(nothing relevant)", 2400)}`,
  ];
  const last = `Lind${voice ? " (spoken)" : ""}: ${clipTo(message, 6000)}`;
  // The conversation fills what's left of the budget, newest turns first.
  const room = 36_000 - fixed.join("\n\n").length - last.length;
  const turns: string[] = [];
  let used = 0;
  for (const h of readThread().slice(-16).reverse()) {
    const line = `${h.role === "lind" ? "Lind" : "You"} (${h.at.slice(0, 10)}): ${h.text.slice(0, 800)}`;
    if (used + line.length > room) break;
    turns.unshift(line);
    used += line.length + 1;
  }
  const user = [...fixed, `Your conversation so far:\n${turns.join("\n") || "(this is your first chat)"}`, last].join("\n\n");
  const days = [...journal.matchAll(/^(\d{4}-\d{2}-\d{2}):$/gm)].map((m) => shortDay(m[1]));
  const sources = [
    ...(profile ? ["my notes on you"] : []),
    ...(vision.total ? ["your vision board"] : []),
    ...(activeSteps.count ? ["your active goals"] : []),
    ...goals.plans.map((t) => `your plan for ${t}`),
    ...(promises.length ? ["what you said you'd do"] : []),
    ...(days.length ? [`your journal (${days.slice(0, 3).join(", ")})`] : []),
    ...hits.map((h) => `${h.kind === "obsidian" ? "Obsidian" : h.kind}: ${clipTo(h.title, 50)}`),
  ];
  return { user, sources };
}

export async function buddyReply(message: string, voice = false): Promise<BuddyTurn> {
  const today = coachNow().day;
  const system = `${BUDDY_VOICE}
Keep it under ~150 words unless he asks for more. When something concrete would help, propose an action.
Return JSON: {"reply": "<markdown>", "actions": [ ... ], "commitments": [{"text": string, "by": "YYYY-MM-DD" | null}], "kept": [string]}.
- commitments: only things HE says in this message he will do ("I'll send the proposal Friday"), in his words, with the date if he gave one (today is ${today}). Plans you suggest don't count. Usually empty.
- kept: ids from "Things he told you he'd do" that this message says he did. Usually empty.
${ACTIONS_SPEC}`;
  const { user, sources } = await buddyContext(message, today, voice);
  let out = await groqJSON<{ reply: string; actions: unknown[]; commitments?: unknown; kept?: unknown }>(system, user, 0.6, { maxTokens: 1000, timeoutMs: 30_000 }).catch(() => null);
  if (!out?.reply && nvidiaReady()) {
    const raw = await nemotron(`${system}\nReturn ONLY the JSON object.`, user, { maxTokens: 1300, temperature: 0.6 }).catch(() => "");
    const m = raw.match(/\{[\s\S]*\}/);
    try {
      out = m ? JSON.parse(m[0]) : null;
    } catch {
      out = null;
    }
  }
  if (out?.reply) {
    try {
      applyCommitments(out.commitments, out.kept);
    } catch {
      // Keeping track is a bonus; the reply still goes out.
    }
  }
  return {
    role: "buddy",
    text: out?.reply?.trim() || "I'm here — the models are busy for a second. Say that again in a minute?",
    actions: cleanActions(out?.actions),
    ...(out?.reply && sources.length ? { sources } : {}),
    at: new Date().toISOString(),
  };
}

// The nightly profile prompt (Sol): what it reads and what it must keep.
export function profileInput(today: string): string {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const vision = visionSummaryForContext(today);
  return [
    `Current profile:\n${readProfile().text || "(empty — write the first one)"}`,
    `Where he says he is right now, in his own words (this beats the profile when they disagree):\n${readStage().text || "(not written yet)"}`,
    ...(vision.total ? [`Vision Board:\n${vision.text}`] : []),
    `Journal, last 7 days:\n${journalBlock(today)}`,
    ...(isOwner() ? [
      `Day scores:\n${recapBlock(today)}`,
      `Said vs did, block by block — today and yesterday:\n${[today, addDays(today, -1)].map((d) => `${d}:\n${mirrorText(mirror(d))}`).join("\n")}`,
      `How locked in he's been:\n${discipline(today).lines.join("\n")}`,
      `His patterns over two weeks of time blocks:\n${patterns(today).lines.join("\n") || "(not enough blocks yet)"}`,
    ] : []),
    `Conversations with the Buddy, last 3 days:\n${readThread()
      .filter((t) => t.at >= since)
      .map((t) => `${t.role === "lind" ? "Lind" : "Buddy"}: ${t.text.slice(0, 600)}`)
      .join("\n")}`,
  ].join("\n\n");
}

export const PROFILE_SYSTEM = `You keep the Buddy's private notes about Lind: a living profile used in every conversation. Update it from the new journal entries, scores and conversations. Keep what's still true, change what changed, drop what's stale. Be concrete (names, numbers, dates). Never invent.
Sections, as markdown with these headings: ## Right now (this week's focus, mood, energy), ## Goals and where they stand, ## What works for him, ## What trips him up (when he starts late, what he skips, what overruns — from the block-by-block record), ## People and projects, ## Things to follow up on (with dates).
Under 450 words. Return ONLY the markdown.`;

// The nightly rewrite: Sol, and Groq when Sol is out of credits, so the notes never go stale.
export async function refreshProfile(today: string): Promise<boolean> {
  const input = profileInput(today);
  const fromSol = await sol(PROFILE_SYSTEM, input, 8 * 60_000).catch(() => "");
  const fromGroq = fromSol ? null : await groqJSON<{ profile: string }>(`${PROFILE_SYSTEM.replace("Return ONLY the markdown.", 'Return JSON: {"profile": "<the markdown>"}.')}`, input, 0.2, { maxTokens: 3000, timeoutMs: 60_000, reasoningEffort: "low" }).catch(() => null);
  const clean = (fromSol || fromGroq?.profile || "").replace(/^```(?:markdown)?\s*|\s*```$/g, "").trim();
  if (clean.length <= 60) return false;
  saveProfile(clean);
  return true;
}
