"use client";

import { Check, Compass, CalendarDays, Crosshair, Flame, NotebookPen } from "lucide-react";
import Link from "next/link";
import type { DailyRitual, RitualPillarKey } from "@/lib/daily-ritual";
import { cn } from "@/lib/utils";

const PILLAR_ICON: Record<RitualPillarKey, typeof Compass> = {
  vision: Compass,
  plan: CalendarDays,
  focus: Crosshair,
  reflect: NotebookPen,
};

function shortDay(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function DailyRitualStrip({ ritual, compact = false }: { ritual: DailyRitual; compact?: boolean }) {
  const activeDays = ritual.last14.filter((d) => d.active).length;

  return (
    <section aria-label="Daily consistency ritual" className={cn("panel overflow-hidden", !compact && "mb-6")}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-display text-[1.15rem] font-medium tracking-[-0.02em] text-text">Daily ritual</h2>
          <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-line bg-bg/50 px-2.5 py-0.5 font-mono text-[11px] text-muted">
            <Flame className={cn("h-3.5 w-3.5", ritual.streak > 0 ? "text-accent" : "text-faint")} aria-hidden />
            {ritual.streak > 0 ? `${ritual.streak}-day streak` : "Start day 1"}
          </span>
          <span className="tnum text-xs text-muted">
            {ritual.completedPillars} of {ritual.pillars.length} pillars today
          </span>
        </div>

        {/* 14-day botanical consistency rhythm */}
        <div
          role="img"
          aria-label={`Last 14 days consistency: active ${activeDays} of 14 days`}
          className="flex items-end gap-1"
        >
          {ritual.last14.map((d, idx) => {
            const isToday = idx === ritual.last14.length - 1;
            const scale = d.score > 0 ? 0.32 + (d.score / 4) * 0.68 : d.active ? 0.42 : 0.16;
            return (
              <span
                key={d.day}
                title={`${shortDay(d.day)}: ${d.score}/4 pillars${d.active && d.score === 0 ? " (active day)" : ""}`}
                className="flex h-6 w-2 items-end overflow-hidden rounded-full bg-bar-track"
              >
                <span
                  className={cn(
                    "block w-full origin-bottom rounded-full transition-transform duration-500 ease-[var(--ease-calm)] motion-reduce:transition-none",
                    d.score >= 3 ? "bg-ok" : d.score > 0 || d.active ? "bg-hud" : "bg-line-hi",
                    isToday && "ring-1 ring-text/50",
                  )}
                  style={{ height: "100%", transform: `scaleY(${scale})` }}
                />
              </span>
            );
          })}
        </div>
      </div>

      {/* Hairline-divided 4-pillar row (no nested cards inside .panel) */}
      <div className="grid grid-cols-2 border-t border-line sm:grid-cols-4">
        {ritual.pillars.map((p, idx) => {
          const Icon = PILLAR_ICON[p.key];
          return (
            <Link
              key={p.key}
              href={p.href}
              className={cn(
                "press group flex items-center gap-2.5 px-4 py-3 transition-colors",
                idx % 2 === 1 && "border-l border-line",
                idx >= 2 && "border-t border-line sm:border-t-0",
                idx > 0 && "sm:border-l sm:border-line",
                p.done
                  ? "bg-ok/[0.06] text-text hover:bg-ok/[0.1]"
                  : p.partial
                    ? "bg-warn/[0.05] text-text hover:bg-warn/[0.09]"
                    : "text-muted hover:bg-panel-hi hover:text-text",
              )}
            >
              <span
                className={cn(
                  "grid h-7 w-7 shrink-0 place-items-center rounded-full border",
                  p.done
                    ? "border-ok/40 bg-ok text-bg"
                    : p.partial
                      ? "border-warn/45 bg-warn/15 text-warn"
                      : "border-line-hi bg-bg-raised text-faint group-hover:text-hud",
                )}
              >
                {p.done ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : <Icon className="h-3.5 w-3.5" strokeWidth={1.85} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-text">{p.label}</span>
                <span className="tnum block truncate text-[11px] text-muted">{p.detail}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
