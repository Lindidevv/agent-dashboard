"use client";

import { ArrowUpRight, CalendarClock, Check, Crosshair, LoaderCircle, MapPin, Play, RotateCcw, Sparkles, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BlockAction, StoredBlock } from "@/lib/plan-store";
import { cn } from "@/lib/utils";
import { KIND_STYLE } from "./today";

// Your day (2026-12-07): calendar appointments and plan blocks on one timeline, each block showing the
// task it's for and ticking it off from the row, with one button that fits the tasks not yet on the
// plan into the free time. Replaces the separate "The plan" and "Schedule" lists.

export type TimelineEvent = { id: string; title: string; start: string; end: string; allDay: boolean; link?: string; location?: string; calendar?: string; color?: string };
type Task = { title: string; done: boolean };
type Row = { at: string; end: string; kind: "event"; e: TimelineEvent } | { at: string; end: string; kind: "block"; b: StoredBlock };

const span = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? ` ${n % 60}m` : ""}` : `${n}m`);

export function DayTimeline({
  day,
  tz,
  now,
  blocks,
  events,
  tasks,
  goals = {},
  unplanned,
  leftMin,
  freeMin,
  dayEnd,
  overflow,
}: {
  day: string;
  tz: string;
  now: string; // "HH:MM" in his time zone, from the server render
  blocks: StoredBlock[];
  events: TimelineEvent[];
  tasks: Record<string, Task>;
  goals?: Record<string, string>;
  unplanned: number;
  leftMin: number;
  freeMin: number;
  dayEnd: string;
  overflow: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

  const allDay = events.filter((e) => e.allDay);
  const rows: Row[] = [
    ...events.filter((e) => !e.allDay).map((e): Row => ({ at: clock(e.start), end: clock(e.end), kind: "event", e })),
    ...blocks.map((b): Row => ({ at: b.start, end: b.end, kind: "block", b })),
  ].sort((a, z) => a.at.localeCompare(z.at) || (a.kind === "event" ? -1 : 1));
  const nowAt = rows.findIndex((r) => r.at > now);
  const done = blocks.filter((b) => b.status === "done").length;

  async function act(id: string, action: BlockAction, completeTask = false, reopenTask = false) {
    setBusy(`${id}:${action}`);
    setNote(null);
    try {
      const res = await fetch("/api/plan/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day, id, action, completeTask, reopenTask }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? `error ${res.status}`);
      if (body?.warning) setNote({ text: body.warning, bad: true });
      router.refresh();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
    } finally {
      setBusy("");
    }
  }

  async function fit() {
    setBusy("fit");
    setNote(null);
    try {
      const res = await fetch("/api/plan/fit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: "" }) });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.summary ?? body?.error ?? `error ${res.status}`);
      setNote({ text: body?.summary ?? "Planned." });
      router.refresh();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
    } finally {
      setBusy("");
    }
  }

  return (
    <section aria-labelledby="your-day" className="mt-8">
      <div className="mb-3 flex items-end justify-between gap-3 px-1">
        <div>
          <h2 id="your-day" className="text-xl font-semibold tracking-[-0.02em]">Your day</h2>
          <p className="tnum text-xs text-muted">
            {blocks.length ? `${done} of ${blocks.length} blocks done · ` : ""}
            {span(leftMin)} planned · {span(freeMin)} free before {dayEnd}
          </p>
        </div>
        {unplanned > 0 && (
          <button
            type="button"
            onClick={() => void fit()}
            disabled={!!busy}
            className="press flex min-h-10 items-center gap-1.5 rounded-full bg-text px-4 text-[13px] font-medium text-bg disabled:opacity-60"
          >
            {busy === "fit" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
            {busy === "fit" ? "Fitting…" : `Fit ${unplanned} task${unplanned === 1 ? "" : "s"} in`}
          </button>
        )}
      </div>

      {note && (
        <p role="status" className={cn("mb-3 rounded-[12px] px-3 py-2 text-[13px]", note.bad ? "border border-bad/30 bg-bad/10 text-bad" : "border border-line text-muted")}>
          {note.text}
        </p>
      )}

      {allDay.length > 0 && (
        <p className="mb-2 flex flex-wrap gap-1.5 px-1">
          {allDay.map((e) => (
            <span key={e.id} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted">{e.title}</span>
          ))}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="panel px-4 py-5 text-sm text-muted">
          {unplanned ? "Nothing on the calendar or the plan yet. Fit your tasks in, or say what the day looks like above." : "A clear day: nothing on the calendar, nothing left to plan."}
        </div>
      ) : (
        <ol className="panel relative overflow-hidden py-1">
          {rows.map((r, i) => (
            <li key={r.kind === "event" ? `e:${r.e.id}` : `b:${r.b.id}`}>
              {i === nowAt && <NowRule at={now} />}
              {r.kind === "event" ? (
                <EventRow r={r} past={r.end <= now} live={r.at <= now && r.end > now} />
              ) : (
                <BlockRow
                  b={r.b}
                  task={r.b.taskId ? tasks[r.b.taskId] : undefined}
                  goalTitle={r.b.goalId ? goals[r.b.goalId] : undefined}
                  live={r.b.status === "running"}
                  past={r.end <= now}
                  busy={busy}
                  act={act}
                />
              )}
            </li>
          ))}
          {nowAt === -1 && <li><NowRule at={now} /></li>}
        </ol>
      )}

      {overflow.length > 0 && (
        <p className="mt-2 px-1 text-xs text-warn">
          Won&apos;t fit before {dayEnd}: {overflow.slice(0, 3).join(", ")}
          {overflow.length > 3 ? ` +${overflow.length - 3}` : ""}. Move something to tomorrow.
        </p>
      )}
    </section>
  );
}

function Time({ at, end, live }: { at: string; end: string; live?: boolean }) {
  return (
    <span className="tnum w-11 shrink-0 pt-0.5 font-mono text-[12px]">
      <span className={cn("block", live ? "text-hud" : "text-text")}>{at}</span>
      <span className="block text-faint">{end}</span>
    </span>
  );
}

function EventRow({ r, past, live }: { r: Extract<Row, { kind: "event" }>; past: boolean; live: boolean }) {
  const body = (
    <>
      <Time at={r.at} end={r.end} live={live} />
      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: live ? "var(--color-hud)" : (r.e.color ?? "var(--color-hermes)") }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-snug">{r.e.title}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className="shrink-0">{live ? "Now" : "Appointment"}</span>
          {r.e.location && (
            <span className="flex min-w-0 items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{r.e.location}</span>
            </span>
          )}
        </span>
      </span>
      {r.e.link && <ArrowUpRight className="h-4 w-4 shrink-0 self-center text-faint" aria-hidden />}
    </>
  );
  const cls = cn("flex min-h-14 items-start gap-3 px-4 py-3", past && "opacity-45");
  return r.e.link ? (
    <a href={r.e.link} target="_blank" rel="noreferrer" className={cn(cls, "transition-colors hover:bg-white/[0.025]")}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function BlockRow({
  b,
  task,
  goalTitle,
  live,
  past,
  busy,
  act,
}: {
  b: StoredBlock;
  task?: Task;
  goalTitle?: string;
  live: boolean;
  past: boolean;
  busy: string;
  act: (id: string, a: BlockAction, completeTask?: boolean, reopenTask?: boolean) => void;
}) {
  const finished = b.status === "done" || task?.done;
  const missed = past && !finished && !live;
  // Unlinked blocks can be ticked directly at any time; linked planned blocks start first so worked sessions
  // stay honest without silently vanishing via isClosedReservation. Undo reopens both block and linked task.
  const tick = () => act(b.id, "done", !!task && !task.done);
  const ticking = busy === `${b.id}:done`;
  const canDirectDone = !task || b.status !== "planned" || past;
  return (
    <div className={cn("flex min-h-14 items-start gap-3 px-4 py-3", finished && "opacity-60", live && "bg-hud/[0.06]")}>
      <Time at={b.start} end={b.end} live={live} />
      <span className={cn("mt-0.5 h-9 w-[3px] shrink-0 rounded-full", KIND_STYLE[b.kind].bar)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className={cn("block text-[15px] leading-snug text-pretty", finished && "text-muted line-through")}>{b.title}</span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          <span className={cn("shrink-0", KIND_STYLE[b.kind].text)}>{live ? "Now" : missed ? "Missed" : KIND_STYLE[b.kind].label}</span>
          {b.goalId && goalTitle && (
            <Link
              href={`/goals/${b.goalId}`}
              className="inline-flex min-w-0 items-center gap-1 text-hud underline-offset-4 hover:underline"
            >
              <Target className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{goalTitle}</span>
            </Link>
          )}
          {task && task.title.trim().toLowerCase() !== b.title.trim().toLowerCase() && (
            <>
              <span className="text-faint" aria-hidden>·</span>
              <span className="truncate">for: {task.title}</span>
            </>
          )}
        </span>
      </span>
      {!finished ? (
        <span className="flex shrink-0 items-center gap-0.5 self-center">
          {b.kind !== "break" && (
            <Link href={`/focus?block=${encodeURIComponent(b.id)}`} aria-label={`Focus on ${b.title}`} title="Focus" className="hit grid h-9 w-9 place-items-center rounded-full text-faint transition-colors hover:bg-white/5 hover:text-hermes">
              <Crosshair className="h-4 w-4" />
            </Link>
          )}
          {!past && !live && (
            <Icon label="Move to tomorrow" onClick={() => act(b.id, "move")} busy={busy === `${b.id}:move`}>
              <CalendarClock className="h-4 w-4" />
            </Icon>
          )}
          {b.status === "planned" && !past && (
            <Icon label={`Start ${b.title}`} onClick={() => act(b.id, "start")} busy={busy === `${b.id}:start`}>
              <Play className="h-4 w-4" />
            </Icon>
          )}
          {canDirectDone && (
            <Icon label={task ? `Done: ${task.title}` : `Finish ${b.title}`} onClick={tick} busy={ticking} tone="ok">
              <Check className="h-4 w-4" />
            </Icon>
          )}
        </span>
      ) : b.status === "done" ? (
        <span className="flex shrink-0 items-center self-center">
          <Icon label={`Undo ${b.title}`} onClick={() => act(b.id, "planned", false, !!task?.done)} busy={busy === `${b.id}:planned`}>
            <RotateCcw className="h-3.5 w-3.5" />
          </Icon>
        </span>
      ) : null}
    </div>
  );
}

function Icon({ label, onClick, busy, tone, children }: { label: string; onClick: () => void; busy?: boolean; tone?: "ok"; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!!busy}
      aria-label={label}
      title={label}
      className={cn(
        "hit press grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40",
        tone === "ok" ? "border border-ok/40 text-ok hover:bg-ok/10" : "text-faint hover:bg-white/5 hover:text-text",
      )}
    >
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : children}
    </button>
  );
}

function NowRule({ at }: { at: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-1" role="separator" aria-label={`Now, ${at}`}>
      <span className="tnum w-11 shrink-0 font-mono text-[11px] text-hud">{at}</span>
      <span className="h-2 w-2 shrink-0 rounded-full bg-hud" aria-hidden />
      <span className="h-px flex-1 bg-hud/50" aria-hidden />
    </div>
  );
}
