import { addDays, dayString } from "../lib/calendar";
import { clockNow, zonedMs } from "../lib/coach";
import { perTenant, userTz } from "../lib/tenant";
import { readVision } from "../lib/vision";
import { listNotices } from "../lib/notifications";
import { notify } from "./notify";

const state = perTenant(() => ({ minute: -1 }));

// A board without times is silent. Use tenant wall time for matching and a durable
// notice key for deduplication across restarts and repeated hours when clocks change.
export async function visionTick(at = new Date()) {
  const minute = Math.floor(at.getTime() / 60_000);
  const last = state();
  if (last.minute === minute) return;
  const cards = readVision();
  last.minute = minute;
  if (!cards.length) return;
  const tz = userTz();
  const day = dayString(tz, at);
  const clock = clockNow(tz, at);
  const due = cards.filter((card) => card.reminder === clock && !card.completed.includes(day));
  if (!due.length) return;
  const sent = new Set(listNotices().map((n) => n.key));
  const pending = due.filter((card) => !sent.has("vision:" + day + ":" + card.id));
  // Only one push per time. Keep separate deduplication keys for cards rescheduled later.
  await Promise.all(
    pending.map(async (card, index) => {
      await notify({
        key: "vision:" + day + ":" + card.id,
        kind: "goal",
        title: index === 0 && pending.length > 1 ? pending.length + " vision reminders" : card.title,
        body: card.why,
        push: { title: "Vision board", body: "Time for the reminder you set." },
        href: "/calendar#vision",
        priority: index === 0 ? 2 : 1,
        retry: false,
        expiresAt: new Date(zonedMs(addDays(day, 1), "00:00", tz)).toISOString(),
      });
    }),
  );
}
