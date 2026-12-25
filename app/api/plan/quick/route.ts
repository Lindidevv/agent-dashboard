import { agenda, calendarConnected, mirrorBlock } from "@/lib/calendar";
import { goalById } from "@/lib/goals";
import { guarded } from "@/lib/guard";
import { activeBlocks, readPlan, reserveFocus } from "@/lib/plan-store";
import { freePlanningSlots, minuteOf, timesOf, toHHMM } from "@/lib/planner-schedule";

export const POST = guarded(async (request) => {
  const data = await request.json().catch(() => null);
  const title = typeof data?.title === "string" ? data.title.trim() : "";
  const { start, length, day } = data ?? {};
  const at = minuteOf(start);
  if (!title || title.length > 200 || !Number.isFinite(at) || start.length !== 5 ||
      !Number.isInteger(length) || length < 10 || length > 240 || at + length > 1439) {
    return Response.json({ error: "Enter a title and a time that fits today." }, { status: 400 });
  }
  let goalId: string | undefined;
  if (data?.goalId !== undefined && data?.goalId !== null && data?.goalId !== "") {
    if (typeof data.goalId !== "string") {
      return Response.json({ error: "Choose an active goal or leave it unlinked." }, { status: 400 });
    }
    const g = goalById(data.goalId.trim());
    if (!g || g.done) {
      return Response.json({ error: "Choose an active goal or leave it unlinked." }, { status: 400 });
    }
    goalId = g.id;
  }

  const schedule = await agenda(1, { strict: true }).catch(() => null);
  if (!schedule || schedule.skipped?.length) {
    return Response.json({ error: "Could not check every calendar. Try again shortly." }, { status: 503 });
  }
  if (schedule.today !== day) {
    return Response.json({ error: "The date changed. Refresh Today." }, { status: 409 });
  }
  const now = new Date();
  now.setUTCSeconds(0, 0);
  const slots = freePlanningSlots(schedule, now, [], "00:00", "23:59", true);
  const fits = slots.some(slot => slot.start <= at && at + length <= slot.end);
  const block = fits && reserveFocus(day, { start, length, title, goalId });
  if (!block) {
    const occupied = activeBlocks(readPlan(day)).map(timesOf);
    const next = freePlanningSlots(schedule, now, occupied, "00:00", "23:59", true)
      .find(slot => slot.end - slot.start >= length);
    return Response.json({
      error: next ? "That time is unavailable." : "No gap that long is left today.",
      suggestion: next ? toHHMM(next.start) : undefined,
    }, { status: 409 });
  }
  const warning = calendarConnected() && !await mirrorBlock(day, { ...block, blockId: block.id }).catch(() => false)
    ? "Saved here. Google Calendar did not confirm the block." : undefined;
  return Response.json({ block, warning }, { status: 201 });
});
