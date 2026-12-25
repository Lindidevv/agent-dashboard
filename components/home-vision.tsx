"use client";

import { ArrowRight, ArrowUpRight, Check, Compass, Flame, LoaderCircle, MessageCircle, Play, Plus, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import type { DailyRitual } from "@/lib/daily-ritual";
import type { GoalStep } from "@/lib/goal-bridge";
import { cn } from "@/lib/utils";
import { formatCountdown, pickNorthStar, visionDaysLeft, visionStreak, visionTrail, type Vision, type VisionColor } from "@/lib/vision-helpers";
import { DailyRitualStrip } from "./daily-ritual-strip";

const VISION_INKS: Record<VisionColor, string> = {
  peach: "var(--color-vision-peach)",
  mint: "var(--color-vision-mint)",
  sky: "var(--color-vision-sky)",
  lilac: "var(--color-vision-lilac)",
};

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

export function HomeVision({
  initial,
  today,
  clock: initialClock,
  tz,
  goalSteps,
  ritual,
}: {
  initial: Vision[];
  today: string;
  clock: string;
  tz: string;
  goalSteps: GoalStep[];
  ritual: DailyRitual;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [clock, setClock] = useState(initialClock);
  const [busyId, setBusyId] = useState("");
  const [focusBusy, setFocusBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => setItems(initial), [initial]);
  useEffect(() => setClock(initialClock), [initialClock]);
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

  const northStar = pickNorthStar(items, today, clock);
  const others = northStar ? items.filter((v) => v.id !== northStar.id) : [];
  const stepByGoal = new Map(goalSteps.map((s) => [s.goalId, s]));

  async function toggleCheck(v: Vision) {
    setBusyId(v.id);
    setError("");
    try {
      const done = !v.completed.includes(today);
      const res = await fetch("/api/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "check", id: v.id, day: today, done }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error ?? "Couldn't update vision board.");
      setItems(out.items);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save check-in.");
    } finally {
      setBusyId("");
    }
  }

  async function startFocus(goalId: string, minutes: number) {
    setFocusBusy(true);
    setError("");
    try {
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "focus", goalId, minutes }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error ?? "Couldn't start focus block.");
      router.push(`/focus?block=${encodeURIComponent(out.block.id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start focus.");
    } finally {
      setFocusBusy(false);
    }
  }

  const northStep = northStar?.goalId ? stepByGoal.get(northStar.goalId) : undefined;
  const northDone = northStar ? northStar.completed.includes(today) : false;
  const northStreak = northStar ? visionStreak(northStar.completed, today) : 0;
  const northCountdown = northStar ? formatCountdown(visionDaysLeft(northStar.targetDate, today)) : null;
  const northTrail = northStar ? visionTrail(northStar.completed, today, 7) : [];
  const checkedCount = items.filter((v) => v.completed.includes(today)).length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-label="Daily vision board" className="min-w-0">
        {!northStar ? (
          <div className="vision-spotlight p-5 sm:p-6" style={{ "--ink": VISION_INKS.mint } as CSSProperties}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 max-w-xl">
                <p className="flex items-center gap-1.5 text-xs font-medium text-hud">
                  <Compass className="h-3.5 w-3.5" aria-hidden />
                  Your daily North Star
                </p>
                <h2 className="font-display mt-1.5 text-[1.5rem] leading-tight font-medium tracking-[-0.025em] text-text">
                  Pin the target you&apos;re building toward
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Put your main target, finish line, and target date on your Vision Board so every morning starts with clarity on what matters.
                </p>
              </div>
              <Link href="/calendar#vision" className="dawn-action shrink-0">
                <Plus className="h-4 w-4" aria-hidden /> Set your vision
              </Link>
            </div>
          </div>
        ) : (
          <div
            className="vision-spotlight p-5 sm:p-6"
            style={{ "--ink": VISION_INKS[northStar.color] ?? VISION_INKS.peach } as CSSProperties}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--ink)" }}>
                    <Compass className="h-3.5 w-3.5" aria-hidden />
                    {northStar.pinned ? "North Star" : "Daily vision"}
                  </span>
                  {northCountdown && (
                    <span className="tnum rounded-full border border-line-hi bg-bg/60 px-2.5 py-0.5 font-mono text-[11px] text-text">
                      {northCountdown}
                    </span>
                  )}
                  {northStreak > 1 && (
                    <span className="tnum inline-flex items-center gap-1 rounded-full border border-line bg-bg/50 px-2 py-0.5 font-mono text-[11px] text-accent">
                      <Flame className="h-3 w-3" aria-hidden />
                      {northStreak}d streak
                    </span>
                  )}
                  <span className="tnum text-muted">
                    {checkedCount}/{items.length} checked in today
                  </span>
                </div>

                <h2 className="font-display mt-2 text-[1.65rem] leading-[1.15] font-medium tracking-[-0.025em] text-text sm:text-[1.95rem]">
                  {northStar.title}
                </h2>

                {northStar.target && (
                  <p className="mt-2 flex items-start gap-2 text-[14.5px] leading-snug text-text">
                    <Target className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--ink)" }} aria-hidden />
                    <span>{northStar.target}</span>
                  </p>
                )}

                {northStar.why && (
                  <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted">{northStar.why}</p>
                )}

                {northStep && (
                  <div className="mt-3.5 max-w-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <Link href={`/goals/${northStep.goalId}`} className="font-medium text-text underline-offset-4 hover:underline">
                        Goal: {northStep.title}
                      </Link>
                      <span className={cn("tnum font-mono text-[11px]", northStep.pace === "behind" ? "text-warn" : northStep.pace === "hit" ? "text-ok" : "text-muted")}>
                        {fmtMin(northStep.weekMin)} / {fmtMin(northStep.targetMin)} this week
                        {northStep.pace === "behind" ? ` · ${fmtMin(northStep.gapMin)} behind` : northStep.pace === "hit" ? " · hit" : " · on pace"}
                      </span>
                    </div>
                    <div className="vision-progress-track mt-1.5">
                      <div
                        className="vision-progress-fill"
                        style={{ transform: `scaleX(${Math.min(1, northStep.weekMin / Math.max(1, northStep.targetMin))})` }}
                      />
                    </div>
                    {northStep.nextAction && (
                      <p className="mt-1.5 text-xs text-muted">
                        Next move: <span className="text-text">{northStep.nextAction.title}</span>
                        <span className="tnum text-faint"> ({northStep.nextAction.minutes}m)</span>
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!!busyId}
                    onClick={() => void toggleCheck(northStar)}
                    aria-pressed={northDone}
                    className={cn(
                      "press inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors disabled:opacity-50",
                      northDone
                        ? "border border-ok/40 bg-ok/15 text-ok"
                        : "bg-text text-bg hover:opacity-95",
                    )}
                  >
                    {busyId === northStar.id ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" strokeWidth={2.5} />
                    )}
                    {northDone ? "Checked in today" : "Check in today"}
                  </button>

                  {northStep && (
                    <button
                      type="button"
                      disabled={focusBusy}
                      onClick={() => void startFocus(northStep.goalId, northStep.nextAction?.minutes ?? 25)}
                      className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-hi bg-bg/60 px-3.5 text-sm text-text hover:border-hud/45 hover:text-hud disabled:opacity-50"
                    >
                      {focusBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      Focus {northStep.nextAction?.minutes ?? 25}m
                    </button>
                  )}

                  <Link
                    href={northStep ? `/calendar?replan=${encodeURIComponent(northStep.stepLine)}#plan` : "/calendar#plan"}
                    className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-bg/45 px-3.5 text-sm text-muted hover:border-line-hi hover:text-text"
                  >
                    Plan today <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>

                  <Link
                    href={`/buddy?ask=${encodeURIComponent(`Help me stay locked on my North Star "${northStar.title}"${northStar.target ? ` (target: ${northStar.target})` : ""} today.`)}`}
                    className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-bg/45 px-3.5 text-sm text-muted hover:border-line-hi hover:text-text"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-hud" aria-hidden /> Ask Buddy
                  </Link>

                  <Link href="/calendar#vision" className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-text">
                    Full vision board <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              </div>

              {/* Right-side 7-day consistency trail */}
              <div className="flex shrink-0 flex-col items-end gap-1.5 self-start">
                <span className="text-[11px] text-faint">Last 7 days</span>
                <div role="img" className="flex items-center gap-1.5" aria-label={`Checked in ${northTrail.filter((d) => d.done).length} of the last 7 days`}>
                  {northTrail.map((d) => (
                    <span key={d.day} title={`${d.day}: ${d.done ? "checked in" : "missed"}`} className="vision-dot" data-done={d.done} />
                  ))}
                </div>
              </div>
            </div>

            {others.length > 0 && (
              <div className="mt-5 border-t border-line pt-3.5">
                <ul className="grid gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                  {others.slice(0, 6).map((v) => {
                    const done = v.completed.includes(today);
                    const cd = formatCountdown(visionDaysLeft(v.targetDate, today));
                    const st = visionStreak(v.completed, today);
                    return (
                      <li
                        key={v.id}
                        style={{ "--ink": VISION_INKS[v.color] ?? VISION_INKS.peach } as CSSProperties}
                        className="flex items-center gap-3 py-1.5"
                      >
                        <button
                          type="button"
                          disabled={!!busyId}
                          aria-pressed={done}
                          aria-label={`Check in for ${v.title}`}
                          onClick={() => void toggleCheck(v)}
                          className={cn(
                            "hit press grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-50",
                            done ? "border-ok/45 bg-ok text-bg" : "border-line-hi text-muted hover:border-hud hover:text-text",
                          )}
                        >
                          {busyId === v.id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className={cn("truncate text-[13.5px] font-medium", done ? "text-muted" : "text-text")}>{v.title}</p>
                          <p className="tnum truncate text-[11.5px] text-faint">
                            {v.target || v.why || (done ? "Checked in today" : "Daily check-in")}
                          </p>
                        </div>
                        {(cd || st > 1) && (
                          <span className="tnum shrink-0 font-mono text-[10.5px] text-muted">
                            {cd ?? `${st}d`}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-2 px-1 text-xs text-warn">{error}</p>}
      </section>

      <DailyRitualStrip ritual={ritual} compact />
    </div>
  );
}
