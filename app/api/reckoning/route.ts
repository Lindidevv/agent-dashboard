import { NextResponse } from "next/server";
import { coachNow } from "@/lib/coach";
import { guarded } from "@/lib/guard";
import { answer, readReckoning } from "@/lib/reckoning";

export const dynamic = "force-dynamic";

function validDay(day: unknown): day is string {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= coachNow().day &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
}

const invalidDay = () => NextResponse.json({ error: "Choose today or an earlier date." }, { status: 400 });

export const GET = guarded(async (request: Request) => {
  const day = new URL(request.url).searchParams.get("day") ?? coachNow().day;
  if (!validDay(day)) return invalidDay();
  return NextResponse.json({ reckoning: readReckoning(day) }, { headers: { "Cache-Control": "private, no-store" } });
}, { owner: true });

// A private note stays in the day record. It is never forwarded to a model or the shared journal.
export const POST = guarded(async (request: Request) => {
  const body = await request.json().catch(() => null);
  if (!validDay(body?.day)) return invalidDay();
  const text = typeof body.answer === "string" ? body.answer.trim() : "";
  if (!text || text.length > 4000) return NextResponse.json({ error: "Write between 1 and 4,000 characters." }, { status: 400 });
  return NextResponse.json({ reckoning: answer(body.day, text) });
}, { owner: true });
