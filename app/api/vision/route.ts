import { randomUUID } from "node:crypto";
import { dayString } from "@/lib/calendar";
import { goalById } from "@/lib/goals";
import { guarded } from "@/lib/guard";
import { userTz } from "@/lib/tenant";
import { colors, readVision, withVisionLock, writeVision, type Vision } from "@/lib/vision";

const error = (error: string, status = 400) => Response.json({ error }, { status });
const board = (items: Vision[], day: string) =>
  Response.json({ items, day }, { headers: { "Cache-Control": "private, no-store" } });

export const GET = guarded(async () => board(readVision(), dayString(userTz())));

export const POST = guarded(async (req) => {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return error("Invalid request.");
  const day = dayString(userTz());
  return withVisionLock(() => {
    const items = readVision();
    const item = items.find((x) => x.id === b.id);
    if (!item && (b.id !== undefined || b.action !== "save")) return error("Card not found.", 404);

    if (b.action === "save") {
      const title = typeof b.title === "string" ? b.title.trim() : "";
      const why = typeof b.why === "string" ? b.why.trim() : "";
      if (!title || title.length > 100 || why.length > 240 || !colors.includes(b.color)) return error("Check the title, note and color.");
      const reminder = b.reminder ?? "";
      if (typeof reminder !== "string" || (reminder && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminder))) return error("Choose a valid reminder time.");
      let goalId: string | undefined = item?.goalId;
      if ("goalId" in b) {
        const raw = b.goalId ?? "";
        if (typeof raw !== "string") return error("Choose a valid goal or leave it unlinked.");
        const trimmed = raw.trim();
        if (trimmed) {
          if (!goalById(trimmed)) return error("Choose a valid goal or leave it unlinked.");
          goalId = trimmed;
        } else {
          goalId = undefined;
        }
      }
      const fields = { title, why, color: b.color, reminder: reminder || undefined, goalId };
      if (item) Object.assign(item, fields);
      else {
        if (items.length >= 12) return error("Remove a card before adding another.", 409);
        items.push({ ...fields, id: randomUUID(), createdDay:day, completed: [] });
      }
    } else if (item && b.action === "check" && typeof b.done === "boolean") {
      if (b.day !== day) return error("The day changed. Refresh your board.", 409);
      item.completed = item.completed.filter((d) => d !== day);
      if (b.done) item.completed.push(day);
    } else if (item && b.action === "delete") {
      items.splice(items.indexOf(item), 1);
    } else return error("Unknown action.");

    writeVision(items);
    return board(items, day);
  });
});
