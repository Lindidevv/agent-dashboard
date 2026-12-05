import fs from "node:fs";
import path from "node:path";
import { addDays } from "./calendar";
import { goalDetail } from "./goal-detail";
import { readGoals } from "./goals";
import { readLog, scorecard, weekOf } from "./mentor";
import { dataDir, vaultDir } from "./tenant";

// The Sunday review (2026-12-05): every open goal's week in numbers — focus against the target, the
// outcome against its straight line, what got counted, how many orders got done — written as a note
// in the vault ("100 - Me/Reviews/") so it sits next to his goals in Obsidian, and kept in data too.
// No model: these are the record's numbers, and they must be exact.

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

export const reviewName = (sunday: string) => `Week ${weekOf(sunday)[0]}.md`;
const dataFile = (sunday: string) => path.join(dataDir(), "reviews", reviewName(sunday));
const vaultFile = (sunday: string) => path.join(vaultDir(), "100 - Me", "Reviews", reviewName(sunday));

export function hasWeeklyReview(sunday: string): boolean {
  return fs.existsSync(dataFile(sunday));
}

export function buildWeeklyReview(sunday: string): string {
  const monday = weekOf(sunday)[0];
  const log = readLog();
  const goals = readGoals().filter((g) => !g.done);
  const parts = goals.map((g) => {
    const d = goalDetail(g.id, sunday, { weeks: 2, orderDays: 7 });
    if (!d) return "";
    const [last, now] = d.weeks;
    const lines = [`## ${g.title}`, ""];
    const target = g.weeklyMin ?? 0;
    lines.push(`- Focus: ${fmtMin(now.focusMin)}${target ? ` of ${fmtMin(target)} (${Math.round((100 * now.focusMin) / target)}%)` : ""}; the week before ${fmtMin(last.focusMin)}.`);
    if (d.plan) {
      const s = scorecard(d.plan, sunday, log);
      const unit = d.plan.outcome.unit ? ` ${d.plan.outcome.unit}` : "";
      lines.push(`- ${d.plan.outcome.label}: ${s.current}${unit}${s.currentAt ? ` (logged ${s.currentAt})` : " (never logged)"}; the straight line says ${s.expected}${unit} by now, ${d.plan.outcome.target}${unit} by ${d.plan.outcome.by}.`);
      for (const i of s.week) lines.push(`- ${i.label}: ${i.done} of ${i.weekly}${i.done >= i.weekly ? " ✓" : ""}`);
      if (s.nextMilestone) lines.push(`- Next milestone: ${s.nextMilestone.label} by ${s.nextMilestone.by}.`);
    } else lines.push("- No plan locked yet.");
    const known = d.orders.filter((o) => o.done !== null);
    if (d.orders.length) lines.push(`- Mentor's orders: ${known.filter((o) => o.done).length} of ${known.length} done.${d.orders.filter((o) => o.done === false).length ? ` Not done: ${d.orders.filter((o) => o.done === false).map((o) => o.title).join("; ")}.` : ""}`);
    if (g.next) lines.push(`- Next action: ${g.next}`);
    return lines.join("\n");
  });
  return [
    "---",
    "tags: [me, goals, review]",
    `week: ${monday}`,
    `modified: ${new Date().toISOString()}`,
    "source: agents.383ks.com",
    "---",
    "",
    `# Week of ${monday} – ${addDays(monday, 6)}`,
    "",
    ...(parts.filter(Boolean).length ? parts.filter(Boolean).flatMap((p) => [p, ""]) : ["No open goals.", ""]),
  ].join("\n");
}

// Writes the review; `vault` says whether the Obsidian copy was written too.
export function writeWeeklyReview(sunday: string): { md: string; vault: boolean } {
  const md = buildWeeklyReview(sunday);
  const save = (file: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.${process.pid}.tmp`, md);
    fs.renameSync(`${file}.${process.pid}.tmp`, file);
  };
  save(dataFile(sunday));
  try {
    save(vaultFile(sunday));
    return { md, vault: true };
  } catch {
    return { md, vault: false };
  }
}
