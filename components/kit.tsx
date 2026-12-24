import Link from "next/link";
import { SplitReveal } from "@/components/calm-motion";
import { cn } from "@/lib/utils";

// Shared Canopy & Loam building blocks. Server-safe (no hooks).

export function PageHeader({ title, sub, right, readout }: { title: string; sub?: React.ReactNode; right?: React.ReactNode; readout?: (string | false | null | undefined)[] }) {
  const items = (readout ?? []).filter((x): x is string => !!x);
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4 pt-2 lg:mb-9 lg:pt-4">
      <div className="min-w-0">
        <h1 className="font-display text-[2.1rem] leading-[1.06] font-medium tracking-[-0.03em] text-balance lg:text-[2.75rem]">
          <SplitReveal text={title} />
        </h1>
        {sub && <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-pretty text-muted">{sub}</p>}
        {items.length > 0 && (
          <p className="hud-label mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {items.map((x) => (
              <span key={x} className="whitespace-nowrap">
                {x}
              </span>
            ))}
          </p>
        )}
      </div>
      {right}
    </header>
  );
}

export function Panel({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("panel", className)} {...rest}>
      {children}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-3 px-1">
      <h2 className="hud-label text-muted">{children}</h2>
      {right && <div className="text-xs text-muted">{right}</div>}
    </div>
  );
}

const DOT: Record<string, string> = {
  ok: "bg-ok",
  bad: "bg-bad",
  warn: "bg-warn",
  claude: "bg-claude",
  codex: "bg-codex",
  hermes: "bg-hermes",
  opencode: "bg-opencode",
  hud: "bg-hud",
  neutral: "bg-faint",
};

export function Dot({ tone, pulse }: { tone: keyof typeof DOT | string; pulse?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0" aria-hidden>
      {pulse && <span className={cn("absolute inset-0 animate-ping rounded-full opacity-55 motion-reduce:hidden", DOT[tone] ?? DOT.neutral)} />}
      <span className={cn("relative h-2 w-2 rounded-full", DOT[tone] ?? DOT.neutral)} />
    </span>
  );
}

const PILL: Record<string, string> = {
  ok: "border-ok/35 bg-ok/8 text-ok",
  bad: "border-bad/35 bg-bad/8 text-bad",
  warn: "border-warn/35 bg-warn/8 text-warn",
  live: "border-hud/35 bg-hud/10 text-hud",
  neutral: "border-line-hi bg-panel text-muted",
};

export function StatusPill({ tone = "neutral", children, pulse }: { tone?: keyof typeof PILL; children: React.ReactNode; pulse?: boolean }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium", PILL[tone])}>
      {pulse && <Dot tone={tone === "live" ? "hud" : tone} pulse />}
      {children}
    </span>
  );
}

export function Segmented({ items, current, label }: { items: { key: string; label: string; href: string; count?: number }[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="-mx-4 mb-5 overflow-x-auto px-4 pb-1">
      <div className="inline-flex gap-1 rounded-full border border-line bg-bg-raised/85 p-1">
        {items.map((x) => {
          const on = x.key === current;
          return (
            <Link
              key={x.key}
              href={x.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-[background-color,color] duration-220 ease-[var(--ease-calm)]",
                on ? "bg-text font-medium text-bg" : "text-muted hover:bg-panel-hi hover:text-text",
              )}
            >
              {x.label}
              {x.count !== undefined && x.count > 0 && <span className={cn("tnum font-mono text-[11px]", on ? "text-bg/65" : "text-faint")}>{x.count}</span>}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function Empty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-5 py-7 text-sm text-pretty text-muted">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Row({ children, className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("flex min-h-14 items-center gap-3 border-b border-line px-4 py-3 last:border-0", className)} {...rest}>
      {children}
    </div>
  );
}
