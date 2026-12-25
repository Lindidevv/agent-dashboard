import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { withLock } from "./file-lock";
import { readGoals } from "./goals";
import { dataDir } from "./tenant";

export const colors = ["peach", "mint", "sky", "lilac"] as const;
export type Vision = {
  id: string;
  title: string;
  why: string;
  color: (typeof colors)[number];
  goalId?: string;
  reminder?: string;
  createdDay?: string;
  completed: string[];
};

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
      completed: Array.isArray(v.completed) ? v.completed : [],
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
    return [
      `- [${v.id}] ${v.title}`,
      v.why ? `why: ${v.why}` : "",
      goalTitle ? `linked goal: ${goalTitle} (${v.goalId})` : "",
      v.reminder ? `reminder ${v.reminder}` : "",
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
