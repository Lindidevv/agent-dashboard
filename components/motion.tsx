"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { SplitReveal } from "@/components/calm-motion";
import { cn } from "@/lib/utils";

// Small motion pieces shared across pages. All settle instantly with reduced motion.

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function CountUp({ value, className, decimals, suffix = "", format }: { value: number; className?: string; decimals?: number; suffix?: string; format?: (n: number) => string }) {
  const show = format ?? ((n: number) => `${decimals === undefined ? Math.round(n).toLocaleString("en") : n.toFixed(decimals)}${suffix}`);
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (reduced()) return setShown(value);
    let raf = 0;
    const run = () => {
      const start = performance.now();
      const a = from.current;
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / 860);
        const e = 1 - Math.pow(1 - k, 4);
        setShown(a + (value - a) * e);
        if (k < 1) raf = requestAnimationFrame(step);
        else from.current = value;
      };
      raf = requestAnimationFrame(step);
    };
    const node = el.current;
    if (!node) return run();
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      run();
    });
    io.observe(node);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);
  return (
    <span ref={el} className={cn("tnum", className)}>
      {show(shown)}
    </span>
  );
}

// Preserved Loop export for any explicit media clip callers.
export function Loop({ name, className }: { name: string; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !reduced()) void v.play().catch(() => {});
      else v.pause();
    });
    io.observe(v);
    return () => io.disconnect();
  }, []);
  return (
    <video ref={video} className={className} poster={`/media/${name}-loop.webp`} muted loop playsInline preload="none" aria-hidden>
      <source src={`/media/${name}-loop.webm`} type="video/webm" />
      <source src={`/media/${name}-loop.mp4`} type="video/mp4" />
    </video>
  );
}

const HERO_TONE: Record<string, { glow: string; stroke: string }> = {
  memory: { glow: "rgb(150 184 133 / 0.22)", stroke: "#96b885" },
  inbox: { glow: "rgb(201 165 116 / 0.20)", stroke: "#c9a574" },
  today: { glow: "rgb(223 146 92 / 0.20)", stroke: "#df925c" },
  room: { glow: "rgb(135 182 167 / 0.20)", stroke: "#87b6a7" },
  website: { glow: "rgb(125 169 186 / 0.20)", stroke: "#7da9ba" },
  agents: { glow: "rgb(126 192 138 / 0.20)", stroke: "#7ec08a" },
  home: { glow: "rgb(150 184 133 / 0.20)", stroke: "#96b885" },
};

// Serene botanical topographic contour backdrop for every section hero (replaces space galaxy loops).
function BotanicalBackdrop({ clip }: { clip: string }) {
  const tone = HERO_TONE[clip] ?? HERO_TONE.memory;
  return (
    <svg
      className="pointer-events-none absolute inset-0 -z-10 h-full w-full opacity-55"
      viewBox="0 0 800 260"
      preserveAspectRatio="xMaxYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <g className="reticle-spin-slow" style={{ transformOrigin: "650px 130px" }}>
        <circle cx="650" cy="130" r="142" stroke={tone.stroke} strokeWidth="0.7" strokeDasharray="2 7" opacity="0.34" />
        <circle cx="650" cy="130" r="98" stroke={tone.stroke} strokeWidth="0.6" strokeDasharray="1 6" opacity="0.24" />
      </g>
      <circle cx="650" cy="130" r="46" fill={tone.stroke} opacity="0.09" />
      {Array.from({ length: 7 }, (_, i) => (
        <path
          key={i}
          d={`M -40 ${160 + i * 16} Q 210 ${108 + i * 12} 430 ${158 + i * 14} T 840 ${112 + i * 15}`}
          stroke={tone.stroke}
          strokeWidth="0.85"
          opacity={Math.max(0.06, 0.28 - i * 0.032)}
        />
      ))}
    </svg>
  );
}

export function SectionHero({
  clip,
  eyebrow,
  title,
  sub,
  right,
  className,
  children,
}: {
  clip: "memory" | "inbox" | "today" | "room" | "website" | "agents" | "home";
  eyebrow?: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  const tone = HERO_TONE[clip] ?? HERO_TONE.memory;
  return (
    <section
      className={cn("section-hero page-in mb-6 px-5 py-6 lg:mb-8 lg:px-8 lg:py-9", className)}
      style={{ "--hero-glow": tone.glow } as CSSProperties}
    >
      <BotanicalBackdrop clip={clip} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <p className="mb-2 text-xs font-medium text-hud">{eyebrow.replace(/\s*·\s*/g, ", ")}</p>}
          <h1 className="font-display text-[2.1rem] leading-[1.06] font-medium tracking-[-0.03em] text-balance lg:text-[2.85rem]">
            {typeof title === "string" ? <SplitReveal text={title} /> : title}
          </h1>
          {sub && <div className="mt-2.5 max-w-[60ch] text-[15px] leading-relaxed text-pretty text-muted">{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function HeroLoop({ clip }: { clip: string }) {
  return <BotanicalBackdrop clip={clip} />;
}
