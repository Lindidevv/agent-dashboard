import { NextResponse } from "next/server";
import { fitDay } from "@/lib/autopilot";
import { guarded } from "@/lib/guard";

export const dynamic = "force-dynamic";
// Sol can take a few minutes on a long dictation.
export const maxDuration = 600;

// { note } → the rest of today re-planned around what's fixed (pinned, done, running, calendar), saved
// and put on the calendar. Called by Say it after a save that touches today, and by "Fit my day".
async function POST_(request: Request) {
  const note = String(((await request.json().catch(() => null)) as { note?: unknown } | null)?.note ?? "").slice(0, 8000);
  try {
    const r = await fitDay(note);
    if (r.reason === "calendar-unverified") return NextResponse.json({ ...r }, { status: 503 });
    if (r.error && r.error !== "no blocks") return NextResponse.json({ ...r }, { status: 409 });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const POST = guarded(POST_);
