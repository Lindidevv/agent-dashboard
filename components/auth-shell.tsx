"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import { CanopyReticle, SplitReveal } from "@/components/calm-motion";
import { Orb } from "@/components/orb";

// Calm botanical sanctuary backdrop shared by sign-in and sign-up.
export function AuthShell({ title, lead, children, onSubmit }: { title: string; lead: string; children: React.ReactNode; onSubmit: (e: React.FormEvent) => void }) {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <span
        className="canopy-breathe pointer-events-none absolute inset-0 bg-[radial-gradient(900px_600px_at_30%_25%,rgb(93_108_73/0.30),transparent_62%),radial-gradient(780px_540px_at_76%_74%,rgb(223_146_92/0.16),transparent_60%)]"
        aria-hidden
      />
      <CanopyReticle className="pointer-events-none absolute top-1/2 left-1/2 h-[min(110vw,740px)] w-[min(110vw,740px)] -translate-x-1/2 -translate-y-1/2 text-hud opacity-50" subtle />
      <Orb className="orb-float pointer-events-none absolute top-1/2 left-1/2 aspect-square w-[min(100vw,640px)] -translate-x-1/2 -translate-y-1/2 opacity-45" />
      <form onSubmit={onSubmit} className="panel brackets rise relative w-full max-w-sm bg-bg-raised/88 p-7 backdrop-blur-xl">
        <p className="text-xs font-medium text-hud">Personal studio, private access</p>
        <h1 className="font-display mt-2 text-[2.15rem] leading-[1.06] font-medium tracking-[-0.03em] text-balance">
          <SplitReveal text={title} />
        </h1>
        <p className="mt-2 text-sm text-muted">{lead}</p>
        {children}
      </form>
    </main>
  );
}

export function Field({ id, label, hint, ...input }: { id: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="mt-4">
      <label className="block text-xs font-medium text-muted" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        name={id}
        {...input}
        className="mt-2 w-full rounded-[14px] border border-line-hi bg-bg/70 px-3.5 py-3 text-base text-text outline-none transition-colors duration-200 focus-visible:border-hud"
      />
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Submit({ busy, disabled, children }: { busy: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      disabled={busy || disabled}
      className="press mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-text px-5 py-3 font-medium text-bg hover:brightness-95 disabled:opacity-55"
    >
      {children}
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRight className="h-4 w-4" aria-hidden />}
    </button>
  );
}

export function FormError({ error }: { error: string }) {
  return (
    <p className="mt-3 min-h-5 text-sm text-bad" aria-live="polite">
      {error}
    </p>
  );
}

export function goNext() {
  const next = new URLSearchParams(window.location.search).get("next");
  window.location.href = next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}
