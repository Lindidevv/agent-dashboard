import { NextResponse } from "next/server";
import { coachNow } from "@/lib/coach";
import { readGoals } from "@/lib/goals";
import { applySay, cleanItems, parseSay, SAY_MAX, touchesDay, undoSay, type SayItem, type Undo } from "@/lib/say";
import { tryFileLease } from "@/lib/async-file-lease";
import { validRequestId, remembered, remember } from "@/lib/idempotency";
import { syncDashboardTasks } from "@/lib/task-sync";
import { ticktickConnected } from "@/lib/ticktick";
import { guarded } from "@/lib/guard";

export const dynamic = "force-dynamic";

// "Say it" (v5.2; v5.4 reviews first). POST { text } → the items it heard, as drafts to review
// (nothing saved; repeats of open tasks and vague ones flagged). POST { items } → the ones he kept,
// checked again and carried out, each with an undo. DELETE { undo } takes one back. Voice is
// transcribed first by /api/transcribe (mode=say) on the page.
async function POST_(request: Request) {
  const body = (await request.json().catch(() => null)) as { text?: unknown; items?: unknown; from?: unknown; requestId?: unknown } | null;
  try {
    if (Array.isArray(body?.items)) {
      // Reserve the save before the first write, including across web processes. A retry
      // after completion returns the receipt; a retry during the save must not write again.
      const rid = body.requestId;
      if (rid !== undefined && !validRequestId(rid)) return NextResponse.json({ error: "Invalid save ID." }, { status: 400 });
      const seen = rid ? remembered("say", rid) : null;
      if (seen) return NextResponse.json(seen);
      const release = rid ? tryFileLease(`say-save-${rid}`) : null;
      if (rid && !release) return NextResponse.json({ error: "This save is still running. Tap Add again in a moment to check it." }, { status: 409 });
      try {
        const existing = rid ? remembered("say", rid) : null;
        if (existing) return NextResponse.json(existing);
        const items = cleanItems(body.items, coachNow().day, new Set(readGoals().filter((g) => !g.done).map((g) => g.id)));
        if (!items.length) return NextResponse.json({ error: "Nothing to add." }, { status: 400 });
        const results = await applySay(items);
        const refit = touchesDay(items.filter((_, i) => !results[i]?.error), coachNow().day);
        if (ticktickConnected() && results.some((r) => !r.error && (r.kind === "task" || r.kind === "block"))) {
          void syncDashboardTasks({ skipCalendar: true }).catch(() => {});
        }
        if (rid) remember("say", rid, { results, refit });
        return NextResponse.json({ results, refit });
      } finally { release?.(); }
    }
    const full = String(body?.text ?? "").trim();
    const text = full.slice(0, SAY_MAX);
    if (!text) return NextResponse.json({ error: "Say or type what to add." }, { status: 400 });
    const dropped: SayItem[] = [];
    const drafts = await parseSay(text, body?.from === "goals" ? "goals" : "today", dropped);
    // What was left out is said, not silent: items it couldn't find in his words, and text past the limit.
    return NextResponse.json({ heard: text, drafts, leftOut: dropped.map((d) => d.title), ...(full.length > text.length ? { cut: full.length - text.length } : {}) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

async function DELETE_(request: Request) {
  const u = ((await request.json().catch(() => null)) as { undo?: Undo } | null)?.undo;
  if (!u || !["task", "block", "event", "goal", "habit"].includes(u.kind) || typeof u.id !== "string") return NextResponse.json({ error: "Nothing to undo." }, { status: 400 });
  try {
    const r = await undoSay(u);
    return NextResponse.json(r, { status: r.ok ? 200 : 404 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

export const POST = guarded(POST_);
export const DELETE = guarded(DELETE_);
