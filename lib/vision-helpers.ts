export const colors = ["peach", "mint", "sky", "lilac"] as const;
export type VisionColor = (typeof colors)[number];

export type Vision = {
  id: string;
  title: string;
  why: string;
  target?: string;
  targetDate?: string;
  pinned?: boolean;
  color: VisionColor;
  goalId?: string;
  reminder?: string;
  createdDay?: string;
  completed: string[];
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDay(day: string): boolean {
  if (!DAY_RE.test(day)) return false;
  const d = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

function shiftUtcDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * Consecutive days checked in ending at `today`. If `today` is not checked yet,
 * counts backward from yesterday so morning never breaks an active streak.
 */
export function visionStreak(completed: readonly string[], today: string): number {
  if (!isValidDay(today) || !completed.length) return 0;
  const set = new Set(completed);
  let streak = 0;
  let offset = set.has(today) ? 0 : 1;
  while (set.has(shiftUtcDay(today, -offset))) {
    streak++;
    offset++;
  }
  return streak;
}

/**
 * Signed calendar days remaining from `today` until `targetDate` (0 = due today, <0 = past).
 */
export function visionDaysLeft(targetDate: string | undefined, today: string): number | null {
  if (!targetDate || !isValidDay(targetDate) || !isValidDay(today)) return null;
  const targetMs = Date.parse(`${targetDate}T12:00:00Z`);
  const todayMs = Date.parse(`${today}T12:00:00Z`);
  return Math.round((targetMs - todayMs) / 86_400_000);
}

export function formatCountdown(daysLeft: number | null): string | null {
  if (daysLeft === null) return null;
  if (daysLeft === 0) return "Target day";
  if (daysLeft > 0) return `${daysLeft}d left`;
  return `${-daysLeft}d past`;
}

/**
 * Last `count` calendar days ending at `today`, oldest first, showing daily check-in presence.
 */
export function visionTrail(completed: readonly string[], today: string, count = 7): { day: string; done: boolean }[] {
  if (!isValidDay(today)) return [];
  const set = new Set(completed);
  return Array.from({ length: count }, (_, i) => {
    const day = shiftUtcDay(today, i - (count - 1));
    return { day, done: set.has(day) };
  });
}

/**
 * Chooses the primary North Star vision to spotlight on Home and Today:
 * 1) explicitly pinned vision, 2) due reminder unchecked, 3) first unchecked, 4) first vision.
 */
export function pickNorthStar(items: readonly Vision[], today: string, clock?: string): Vision | null {
  if (!items.length) return null;
  const pinned = items.find((i) => i.pinned);
  if (pinned) return pinned;
  if (clock) {
    const due = items.find((i) => i.reminder && i.reminder <= clock && !i.completed.includes(today));
    if (due) return due;
  }
  return items.find((i) => !i.completed.includes(today)) ?? items[0];
}
