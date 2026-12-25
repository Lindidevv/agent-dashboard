import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { withLock } from "./file-lock";
import { readGoals } from "./goals";
import { dataDir } from "./tenant";
import { colors, formatCountdown, isValidDay, visionDaysLeft, visionStreak, type Vision, type VisionColor } from "./vision-helpers";

export { colors, type Vision, type VisionColor };

const file = () => path.join(dataDir(), "vision.json");

export function readVision(): Vision[] {
  try {
    const items = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (!Array.isArray(items)) throw new Error("Unreadable vision board");
    return items;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export function readVisionSafe(): Vision[] {
  try {
    return readVision().map((v) => ({
      ...v,
      why: typeof v.why === "string" ? v.why : "",
      target: typeof v.target === "string" && v.target.trim() ? v.target.trim() : undefined,
      targetDate: typeof v.targetDate === "string" && isValidDay(v.targetDate) ? v.targetDate : undefined,
      pinned: v.pinned === true || undefined,
      color: colors.includes(v.color) ? v.color : "peach",
      completed: Array.isArray(v.completed) ? v.completed.filter((d): d is string => typeof d === "string") : [],
    }));
  } catch {
    return [];
  }
}

export function withVisionLock<T>(fn: () => T): T {
  return withLock("vision", fn);
}

export function visionSummaryForContext(today: string): { text: string; checked: number; total: number } {
  const items = readVisionSafe();
  if (!items.length) return { text: "", checked: 0, total: 0 };
  const goals = new Map(readGoals().map((g) => [g.id, g.title]));
  let checked = 0;
  const lines = items.map((v) => {
    const done = v.completed.includes(today);
    if (done) checked++;
    const goalTitle = v.goalId ? goals.get(v.goalId) : undefined;
    const streak = visionStreak(v.completed, today);
    const countdown = formatCountdown(visionDaysLeft(v.targetDate, today));
    return [
      `- [${v.id}]${v.pinned ? " [NORTH STAR]" : ""} ${v.title}`,
      v.target ? `target: ${v.target}` : "",
      v.targetDate ? `target date ${v.targetDate}${countdown ? ` (${countdown})` : ""}` : "",
      v.why ? `why: ${v.why}` : "",
      goalTitle ? `linked goal: ${goalTitle} (${v.goalId})` : "",
      v.reminder ? `reminder ${v.reminder}` : "",
      streak > 1 ? `${streak}-day streak` : "",
      done ? "checked in today" : "not checked in yet",
    ].filter(Boolean).join(" | ");
  });
  return { text: lines.join("\n"), checked, total: items.length };
}

// Web writes are synchronous. The runner only reads the last fully published board.
export function writeVision(items: Vision[]) {
  fs.mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  const tmp = file() + "." + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(items), { mode: 0o600 });
    fs.renameSync(tmp, file());
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
