"use client";

import { useEffect } from "react";
import { cn } from "@/lib/utils";

// Global pointer-sunlight binder (React-Bits SpotlightCard pattern, zero React re-renders).
// Updates --spot-x / --spot-y on hovered .panel / .dawn-cover / .section-hero surfaces at 60fps.
// Skipped automatically on touch devices and under prefers-reduced-motion: reduce.
export function SpotlightTracker() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || reduce.matches) return;

    let raf = 0;
    let activeEl: HTMLElement | null = null;
    let clientX = 0;
    let clientY = 0;

    const update = () => {
      raf = 0;
      if (!activeEl) return;
      const rect = activeEl.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      activeEl.style.setProperty("--spot-x", `${x.toFixed(1)}px`);
      activeEl.style.setProperty("--spot-y", `${y.toFixed(1)}px`);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(".panel, .dawn-cover, .section-hero");
      if (activeEl && activeEl !== target) {
        activeEl.removeAttribute("data-spot");
      }
      activeEl = target ?? null;
      if (!activeEl) return;
      activeEl.setAttribute("data-spot", "on");
      clientX = e.clientX;
      clientY = e.clientY;
      if (!raf) raf = requestAnimationFrame(update);
    };

    const onLeave = () => {
      if (activeEl) {
        activeEl.removeAttribute("data-spot");
        activeEl = null;
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
      if (activeEl) activeEl.removeAttribute("data-spot");
    };
  }, []);

  return null;
}

// Oryzo-inspired botanical drafting compass reticle: fine concentric dashed rings + cardinal seeds.
// Pure vector, GPU-rotated very slowly at rest, paused under reduced motion.
export function CanopyReticle({ className, subtle = false }: { className?: string; subtle?: boolean }) {
  return (
    <svg
      className={cn("pointer-events-none select-none", className)}
      viewBox="0 0 240 240"
      fill="none"
      aria-hidden="true"
    >
      <g className="reticle-spin-slow" style={{ transformOrigin: "120px 120px" }}>
        <circle
          cx="120"
          cy="120"
          r="102"
          stroke="currentColor"
          strokeWidth="0.75"
          strokeDasharray="2 6"
          opacity={subtle ? "0.22" : "0.34"}
        />
        <circle cx="120" cy="18" r="2.2" fill="currentColor" opacity={subtle ? "0.4" : "0.65"} />
        <circle cx="222" cy="120" r="1.6" fill="currentColor" opacity={subtle ? "0.28" : "0.45"} />
        <circle cx="120" cy="222" r="2.2" fill="currentColor" opacity={subtle ? "0.4" : "0.65"} />
        <circle cx="18" cy="120" r="1.6" fill="currentColor" opacity={subtle ? "0.28" : "0.45"} />
      </g>
      <g className="reticle-spin-reverse" style={{ transformOrigin: "120px 120px" }}>
        <circle
          cx="120"
          cy="120"
          r="76"
          stroke="currentColor"
          strokeWidth="0.65"
          strokeDasharray="1 5"
          opacity={subtle ? "0.18" : "0.28"}
        />
      </g>
      <line x1="120" y1="6" x2="120" y2="28" stroke="currentColor" strokeWidth="0.6" opacity="0.22" />
      <line x1="120" y1="212" x2="120" y2="234" stroke="currentColor" strokeWidth="0.6" opacity="0.22" />
      <line x1="6" y1="120" x2="28" y2="120" stroke="currentColor" strokeWidth="0.6" opacity="0.22" />
      <line x1="212" y1="120" x2="234" y2="120" stroke="currentColor" strokeWidth="0.6" opacity="0.22" />
    </svg>
  );
}

// React-Bits inspired smooth text veil reveal: visible by default when scripting is off,
// settles calmly with clip-path + gentle vertical glide.
export function SplitReveal({ text, className }: { text: string; className?: string }) {
  const words = text.split(" ");
  return (
    <span className={cn("inline", className)}>
      {words.map((word, idx) => (
        <span key={`${word}-${idx}`} className="inline-block overflow-hidden align-bottom pb-[0.06em] -mb-[0.06em]">
          <span
            className="calm-word inline-block"
            style={{ animationDelay: `${Math.min(idx * 42, 260)}ms` }}
          >
            {word}
            {idx < words.length - 1 ? "\u00A0" : ""}
          </span>
        </span>
      ))}
    </span>
  );
}
