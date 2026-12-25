"use client";

import { ArrowUpRight, Bell, Check, Compass, Flame, LoaderCircle, MessageCircle, Pencil, Play, Plus, Star, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { DailyRitual } from "@/lib/daily-ritual";
import type { GoalStep } from "@/lib/goal-bridge";
import { cn } from "@/lib/utils";
import { formatCountdown, pickNorthStar, visionDaysLeft, visionStreak, visionTrail, type Vision, type VisionColor } from "@/lib/vision-helpers";
import { SplitReveal } from "./calm-motion";
import { DailyRitualStrip } from "./daily-ritual-strip";
import { Horizon } from "./horizon";

const inks: Record<VisionColor, string> = {
  peach: "var(--color-vision-peach)",
  mint: "var(--color-vision-mint)",
  sky: "var(--color-vision-sky)",
  lilac: "var(--color-vision-lilac)",
};
const COLOR_LABELS: Record<VisionColor, string> = {
  peach: "Warm clay",
  mint: "Sage moss",
  sky: "Morning sky",
  lilac: "Dusk lilac",
};

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
type Sample = { day: string; done: number; total: number };
function date(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}

export function DayStudio({
  initial,
  week,
  owner,
  now,
  tz,
  visionDay,
  goals = [],
  goalSteps = [],
  ritual,
}: {
  initial: Vision[];
  week: Sample[];
  owner: boolean;
  now: string;
  tz: string;
  visionDay?: string;
  goals?: { id: string; title: string }[];
  goalSteps?: GoalStep[];
  ritual?: DailyRitual;
}) {
  const today = week[6].day;
  const checkDay = visionDay ?? today;
  const router = useRouter();
  const [edit, setEdit] = useState<Vision | null>();
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (edit === undefined) return;
    const form = editor.current;
    if (!form) return;
    const bounds = form.getBoundingClientRect();
    if (bounds.bottom > window.innerHeight - 90 || bounds.top < 70) {
      form.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
  }, [edit]);
  const [items, setItems] = useState(initial);
  const [clock, setClock] = useState(now);
  const [busy, setBusy] = useState(false);
  const [focusBusyId, setFocusBusyId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setItems(initial), [initial]);
  useEffect(() => {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const tick = () => {
      if (document.hidden) return;
      if (new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(new Date()) !== today) {
        router.refresh();
        return;
      }
      setClock(fmt.format(new Date()));
    };
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [today, tz, router]);

  const current = week[6];
  const checkedToday = items.filter((i) => i.completed.includes(checkDay)).length;
  const due = (i: Vision) => Boolean(i.reminder && i.reminder <= clock && !i.completed.includes(checkDay));
  const northStar = pickNorthStar(items, checkDay, clock);
  const others = northStar ? items.filter((i) => i.id !== northStar.id) : [];
  const progress = (current.done + checkedToday) / Math.max(1, current.total + items.length);
  const stepByGoal = new Map(goalSteps.map((s) => [s.goalId, s]));
  const goalTitleById = new Map(goals.map((g) => [g.id, g.title]));
  const northCountdown = northStar ? formatCountdown(visionDaysLeft(northStar.targetDate, checkDay)) : null;

  function sendStepToPlanner(stepText: string) {
    window.dispatchEvent(new CustomEvent("today-plan-transcript", { detail: stepText, cancelable: true }));
  }

  async function startFocus(visionId: string, goalId: string, minutes: number) {
    setFocusBusyId(visionId);
    setError("");
    try {
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "focus", goalId, minutes }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) {
        setError(out?.error ?? "Couldn’t start focus block.");
        return;
      }
      router.push(`/focus?block=${encodeURIComponent(out.block.id)}`);
    } catch {
      setError("Couldn’t reach the dashboard. Try again.");
    } finally {
      setFocusBusyId("");
    }
  }

  async function submit(data: object) {
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/api/vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const result = await r.json();
      if (!r.ok) {
        setError(result.error || "Couldn’t save. Try again.");
        return;
      }
      setItems(result.items);
      setEdit(undefined);
      router.refresh();
    } catch {
      setError("Couldn’t reach the dashboard. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function renderGoalMeta(i: Vision) {
    const step = i.goalId ? stepByGoal.get(i.goalId) : undefined;
    const linkedGoalName = step?.title ?? (i.goalId ? goalTitleById.get(i.goalId) : undefined);
    if (!linkedGoalName) return null;
    const pct = step ? Math.min(1, step.weekMin / Math.max(1, step.targetMin)) : 0;
    return (
      <div className="mt-3 border-t border-line/80 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <Link href={`/goals/${i.goalId}`} className="inline-flex items-center gap-1.5 font-medium text-text underline-offset-4 hover:underline">
            <Target size={13} className="shrink-0 text-hud" aria-hidden />
            <span>{linkedGoalName}</span>
          </Link>
          {step && (
            <span className={cn("tnum font-mono text-[11px]", step.pace === "behind" ? "text-warn" : step.pace === "hit" ? "text-ok" : "text-muted")}>
              {fmtMin(step.weekMin)}/{fmtMin(step.targetMin)} this week
              {step.pace === "behind" ? ` · ${fmtMin(step.gapMin)} behind` : step.pace === "hit" ? " · hit" : " · on pace"}
            </span>
          )}
        </div>
        {step && (
          <div className="vision-progress-track mt-1.5">
            <div className="vision-progress-fill" style={{ transform: `scaleX(${pct})` }} />
          </div>
        )}
        {step?.nextAction && (
          <div className="mt-2 flex flex-col gap-2 text-xs text-muted sm:flex-row sm:items-center">
            <span className="min-w-0 flex-1 leading-snug">
              Next: <span className="text-text">{step.nextAction.title}</span>
              <span className="tnum text-faint"> ({step.nextAction.minutes}m)</span>
            </span>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {!step.onTodayPlan && (
                <button
                  type="button"
                  onClick={() => sendStepToPlanner(step.stepLine)}
                  className="hit press rounded-full border border-line-hi px-2.5 py-0.5 text-[11.5px] text-text hover:border-hud/50 hover:text-hud"
                >
                  + Plan step
                </button>
              )}
              <button
                type="button"
                disabled={busy || focusBusyId === i.id}
                onClick={() => void startFocus(i.id, step.goalId, step.nextAction?.minutes ?? 25)}
                className="hit press inline-flex items-center gap-1 rounded-full border border-line-hi px-2.5 py-0.5 text-[11.5px] text-text hover:border-hud/50 hover:text-hud disabled:opacity-50"
              >
                {focusBusyId === i.id ? <LoaderCircle size={11} className="animate-spin" /> : <Play size={10} />}
                Focus
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <section id="vision" className="studio scroll-mt-20" style={{ "--sun": inks[northStar?.color ?? "peach"] } as CSSProperties}>
      <header className="dawn-cover mb-5">
        <Horizon value={progress} />
        <div className="dawn-copy">
          <p className="text-sm text-muted">{date(today, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>
            <SplitReveal text="Today" />
          </h1>
          <p aria-live="polite" className="text-[15px] text-muted">
            {current.total
              ? `${current.done + checkedToday} of ${current.total + items.length} finished`
              : items.length
                ? `${checkedToday} of ${items.length} vision check-in${items.length === 1 ? "" : "s"} complete`
                : "Start with one clear target and a simple plan."}
          </p>
          {northStar && (
            <p className="mt-2.5 flex flex-wrap items-center gap-2 text-sm text-text">
              <Compass size={15} className="shrink-0" style={{ color: "var(--sun)" }} aria-hidden />
              <span className="font-medium">{northStar.title}</span>
              {northCountdown && (
                <span className="tnum rounded-full border border-line-hi bg-bg/60 px-2 py-0.5 font-mono text-[11px] text-muted">
                  {northCountdown}
                </span>
              )}
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <a href="#plan" className="dawn-action">
              Plan day <ArrowUpRight size={16} />
            </a>
            <Link className="dawn-tool" href="/goals">
              Goals
            </Link>
            <Link className="dawn-tool" href="/buddy">
              Buddy
            </Link>
            {owner && (
              <Link className="dawn-tool" href="/mirror">
                Reflect
              </Link>
            )}
          </div>
        </div>
      </header>

      {ritual && <DailyRitualStrip ritual={ritual} />}

      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2>Vision board</h2>
          <p className="tnum text-xs text-muted">
            {items.length
              ? `${checkedToday} of ${items.length} checked in today · your daily target & direction`
              : "Keep your target visible every morning so daily plans serve where you’re headed."}
          </p>
        </div>
        {edit === undefined && items.length < 12 && (
          <button
            className="dawn-tool"
            disabled={busy}
            onClick={() => {
              setEdit(null);
              setError("");
            }}
          >
            <Plus size={16} /> Add vision
          </button>
        )}
      </div>

      {edit !== undefined ? (
        <form
          ref={editor}
          className="vision-form"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const raw = Object.fromEntries(fd);
            void submit({
              ...raw,
              pinned: fd.get("pinned") === "on",
              action: "save",
              id: edit?.id,
            });
          }}
        >
          <label>
            What are you working towards?
            <input autoFocus name="title" maxLength={100} required defaultValue={edit?.title} placeholder="Become an AI Engineer" />
          </label>
          <label>
            Concrete target / finish line (optional)
            <input name="target" maxLength={140} defaultValue={edit?.target ?? ""} placeholder="Ship 3 production AI systems + pass 5 mock interviews" />
          </label>
          <label>
            Why it matters (optional)
            <textarea name="why" rows={2} maxLength={240} defaultValue={edit?.why} placeholder="What changes in your life when you hit this?" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              Target date (optional)
              <input name="targetDate" type="date" defaultValue={edit?.targetDate ?? ""} className="[color-scheme:dark]" />
            </label>
            {(goals.length > 0 || !!edit?.goalId) && (
              <label>
                Linked goal (optional)
                <select name="goalId" defaultValue={edit?.goalId ?? ""}>
                  <option value="">None (standalone vision)</option>
                  {edit?.goalId && !goals.some((g) => g.id === edit.goalId) && (
                    <option value={edit.goalId}>Linked goal (completed/archived)</option>
                  )}
                  {goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              Daily reminder (optional) · {new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts().find((part) => part.type === "timeZoneName")?.value}
              <input name="reminder" type="time" defaultValue={edit?.reminder} className="[color-scheme:dark]" />
            </label>
            <label>
              Tone color
              <select name="color" defaultValue={edit?.color ?? "peach"}>
                {(Object.keys(inks) as VisionColor[]).map((c) => (
                  <option key={c} value={c}>
                    {COLOR_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="!flex items-center gap-2.5 text-sm text-text">
            <input type="checkbox" name="pinned" defaultChecked={!!edit?.pinned} className="h-4 w-4 accent-[var(--color-hud)]" />
            Pin as my daily North Star (shown first on Home &amp; Today)
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="dawn-action" disabled={busy}>
              Save vision
            </button>
            <button
              type="button"
              className="dawn-tool"
              disabled={busy}
              onClick={() => {
                setEdit(undefined);
                setError("");
              }}
            >
              Cancel
            </button>
            {edit && (
              <button
                type="button"
                className="dawn-tool ml-auto"
                disabled={busy}
                onClick={() => {
                  if (confirm("Delete this vision and its check-ins?")) void submit({ action: "delete", id: edit.id });
                }}
              >
                Delete
              </button>
            )}
          </div>
        </form>
      ) : northStar ? (
        <div className="flex flex-col gap-3.5">
          {/* Primary North Star Spotlight */}
          {(() => {
            const i = northStar;
            const done = i.completed.includes(checkDay);
            const streak = visionStreak(i.completed, checkDay);
            const cd = formatCountdown(visionDaysLeft(i.targetDate, checkDay));
            const trail = visionTrail(i.completed, checkDay, 7);
            const step = i.goalId ? stepByGoal.get(i.goalId) : undefined;
            const askPrompt = step?.nextAction
              ? `Help me move my North Star "${i.title}" (goal: ${step.title}) forward today — next step is "${step.nextAction.title}". What's the best way to execute it?`
              : `What's one concrete step I should put on today's plan to move "${i.title}"${i.target ? ` (target: ${i.target})` : ""} forward?`;
            return (
              <article className="vision-spotlight p-5 sm:p-6" style={{ "--ink": inks[i.color] } as CSSProperties}>
                <div className="flex items-start gap-4">
                  <button
                    className="vision-check shrink-0"
                    disabled={busy}
                    aria-label={`Check in for ${i.title}`}
                    aria-pressed={done}
                    onClick={() => void submit({ action: "check", id: i.id, day: checkDay, done: !done })}
                  >
                    <Check size={21} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 font-medium" style={{ color: "var(--ink)" }}>
                        <Compass size={13} aria-hidden />
                        {i.pinned ? "North Star" : "Spotlight vision"}
                      </span>
                      {cd && (
                        <span className="tnum rounded-full border border-line-hi bg-bg/60 px-2.5 py-0.5 font-mono text-[11px] text-text">
                          {cd}
                        </span>
                      )}
                      {streak > 1 && (
                        <span className="tnum inline-flex items-center gap-1 font-mono text-[11px] text-accent">
                          <Flame size={12} aria-hidden />
                          {streak}d streak
                        </span>
                      )}
                      <span role="img" className="ml-auto flex items-center gap-1.5" aria-label={`Checked in ${trail.filter((d) => d.done).length} of last 7 days`}>
                        {trail.map((d) => (
                          <span key={d.day} title={`${d.day}: ${d.done ? "checked in" : "missed"}`} className="vision-dot" data-done={d.done} />
                        ))}
                      </span>
                    </div>

                    <h3 className="font-display mt-2 text-[1.45rem] leading-tight font-medium tracking-[-0.02em] text-text sm:text-[1.65rem]">
                      {i.title}
                    </h3>

                    {i.target && (
                      <p className="mt-2 flex items-start gap-2 text-[14.5px] leading-snug text-text">
                        <Target size={15} className="mt-0.5 shrink-0" style={{ color: "var(--ink)" }} aria-hidden />
                        <span>{i.target}</span>
                      </p>
                    )}

                    {i.why && <p className="mt-1.5 text-sm leading-relaxed text-muted">{i.why}</p>}

                    {renderGoalMeta(i)}

                    <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
                      <span>{done ? "Checked in today" : due(i) ? "Ready for your check-in" : "Daily check-in"}</span>
                      {i.reminder && (
                        <span className="inline-flex items-center gap-1">
                          <Bell size={12} aria-hidden />
                          {i.reminder}
                        </span>
                      )}
                      <Link href={`/buddy?ask=${encodeURIComponent(askPrompt)}`} className="inline-flex items-center gap-1 text-muted hover:text-text">
                        <MessageCircle size={12} aria-hidden /> Ask Buddy
                      </Link>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void submit({ action: "pin", id: i.id, pinned: !i.pinned })}
                        className="inline-flex items-center gap-1 text-muted hover:text-text disabled:opacity-50"
                      >
                        <Star size={12} className={i.pinned ? "fill-current text-accent" : ""} aria-hidden />
                        {i.pinned ? "Pinned" : "Pin as North Star"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEdit(i);
                          setError("");
                        }}
                        className="ml-auto inline-flex items-center gap-1 text-muted hover:text-text"
                      >
                        <Pencil size={12} aria-hidden /> Edit
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })()}

          {/* Remaining Vision Cards */}
          {others.length > 0 && (
            <ul className="grid gap-3.5 sm:grid-cols-2">
              {others.map((i) => {
                const done = i.completed.includes(checkDay);
                const streak = visionStreak(i.completed, checkDay);
                const cd = formatCountdown(visionDaysLeft(i.targetDate, checkDay));
                const trail = visionTrail(i.completed, checkDay, 7);
                const step = i.goalId ? stepByGoal.get(i.goalId) : undefined;
                const askPrompt = step?.nextAction
                  ? `Help me move my vision "${i.title}" (goal: ${step.title}) forward today — next step is "${step.nextAction.title}". What's the best way to execute it?`
                  : `What's one concrete step I should put on today's plan to move "${i.title}" forward?`;
                return (
                  <li key={i.id} className="vision-card flex flex-col p-4" style={{ "--ink": inks[i.color] } as CSSProperties}>
                    <div className="flex items-start gap-3">
                      <button
                        className="vision-check !h-10 !w-10 shrink-0"
                        disabled={busy}
                        aria-label={`Check in for ${i.title}`}
                        aria-pressed={done}
                        onClick={() => void submit({ action: "check", id: i.id, day: checkDay, done: !done })}
                      >
                        <Check size={18} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-[16px] leading-snug font-medium tracking-[-0.015em]" style={{ color: "var(--ink)" }}>
                            {i.title}
                          </h3>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Pin ${i.title} as North Star`}
                              title="Pin as North Star"
                              onClick={() => void submit({ action: "pin", id: i.id, pinned: true })}
                              className="hit grid h-8 w-8 place-items-center rounded-full text-faint hover:bg-panel-hi hover:text-accent disabled:opacity-50"
                            >
                              <Star size={14} />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Edit ${i.title}`}
                              onClick={() => {
                                setEdit(i);
                                setError("");
                              }}
                              className="hit grid h-8 w-8 place-items-center rounded-full text-faint hover:bg-panel-hi hover:text-text disabled:opacity-50"
                            >
                              <Pencil size={14} />
                            </button>
                          </div>
                        </div>

                        {(cd || streak > 1) && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            {cd && <span className="tnum text-text">{cd}</span>}
                            {streak > 1 && (
                              <span className="tnum inline-flex items-center gap-0.5 text-accent">
                                <Flame size={11} aria-hidden />
                                {streak}d
                              </span>
                            )}
                          </div>
                        )}

                        {i.target && (
                          <p className="mt-1.5 text-[13.5px] leading-snug text-text">{i.target}</p>
                        )}
                        {i.why && <p className="mt-1 text-xs leading-relaxed text-muted">{i.why}</p>}
                      </div>
                    </div>

                    {renderGoalMeta(i)}

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-muted">
                      <div className="flex items-center gap-2">
                        <span role="img" className="flex items-center gap-1" aria-label={`Checked in ${trail.filter((d) => d.done).length} of last 7 days`}>
                          {trail.map((d) => (
                            <span key={d.day} title={`${d.day}: ${d.done ? "checked in" : "missed"}`} className="vision-dot" data-done={d.done} />
                          ))}
                        </span>
                        {i.reminder && (
                          <span className="inline-flex items-center gap-1 text-[11px]">
                            <Bell size={11} aria-hidden />
                            {i.reminder}
                          </span>
                        )}
                      </div>
                      <Link href={`/buddy?ask=${encodeURIComponent(askPrompt)}`} className="inline-flex items-center gap-1 text-muted hover:text-text">
                        <MessageCircle size={12} aria-hidden /> Ask Buddy
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="vision-spotlight p-5 sm:p-6" style={{ "--ink": inks.mint } as CSSProperties}>
          <p className="font-display text-lg font-medium text-text">Name what you&apos;re building toward</p>
          <p className="mt-1 max-w-[60ch] text-sm text-muted">
            Add your North Star target, finish line, and target date. It will appear on Home and Today every morning so your daily schedule stays locked onto what matters.
          </p>
          <button
            type="button"
            className="dawn-action mt-4"
            onClick={() => {
              setEdit(null);
              setError("");
            }}
          >
            <Plus size={16} /> Add your first vision
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-warn">
          {error}
        </p>
      )}
    </section>
  );
}
