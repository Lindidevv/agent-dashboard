"use client";

import Link from "next/link";
import { AgentLogo, type LogoState } from "@/components/agent-logo";
import { NebulaCard } from "@/components/orb";
import { AGENT_HEX, AGENT_LABELS, type AgentKey } from "@/lib/agents";
import { cn } from "@/lib/utils";

// The home centrepiece: the Living Canopy Core with the four agents docked around it.
// Each dock shows the agent's real mark, its state and what it's on. On the phone the docks sit in a grid under the core.

export type Dock = { agent: AgentKey; ready: boolean; working?: string; queued: number; note: string };

const SPOT: Record<AgentKey, string> = {
  claude: "left-0 top-[14%]",
  codex: "right-0 top-[14%] flex-row-reverse text-right",
  opencode: "left-0 bottom-[14%]",
  hermes: "right-0 bottom-[14%] flex-row-reverse text-right",
};
const WIRE: Record<AgentKey, string> = {
  claude: "M 16 22 L 38 40",
  codex: "M 84 22 L 62 40",
  opencode: "M 16 78 L 38 60",
  hermes: "M 84 78 L 62 60",
};

const stateOf = (d: Dock): LogoState => (!d.ready ? "off" : d.working ? "working" : "ready");
const lineOf = (d: Dock) => (!d.ready ? "Not set up" : d.working ? d.working : d.queued ? `${d.queued} queued` : "Idle, ready");

function DockCard({ d, className }: { d: Dock; className?: string }) {
  return (
    <Link
      href="/agents"
      className={cn(
        "group flex max-w-[214px] items-center gap-3 rounded-[16px] p-1.5 pr-3 transition-[background-color,border-color,box-shadow] duration-300 ease-[var(--ease-calm)] hover:bg-panel-hi sm:border sm:border-line sm:bg-bg-raised/85 sm:backdrop-blur-md hover:sm:border-hud/35",
        className,
      )}
      aria-label={`${AGENT_LABELS[d.agent]}: ${lineOf(d)}`}
    >
      <AgentLogo agent={d.agent} size="lg" state={stateOf(d)} />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium tracking-[-0.01em] text-text">{AGENT_LABELS[d.agent]}</span>
        <span className={cn("block truncate text-xs", d.working ? "text-text/85" : "text-faint")}>{lineOf(d)}</span>
      </span>
    </Link>
  );
}

export function CoreStage({ docks, readout }: { docks: Dock[]; readout: string[] }) {
  const working = docks.filter((d) => d.working).map((d) => d.agent);
  return (
    <section className="panel brackets relative overflow-hidden" aria-label="Agents">
      <div className="relative h-[300px] sm:h-[380px] lg:h-[440px]">
        <NebulaCard state={working.length ? "thinking" : "idle"} className="absolute inset-0 !rounded-none !border-0 !shadow-none" />
        <p className="hud-label absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-bg-raised/75 px-3 py-1 whitespace-nowrap backdrop-blur-md">
          <span className={cn("h-1.5 w-1.5 rounded-full", working.length ? "bg-ok" : "bg-hud/80")} />
          {working.length ? `Core active (${working.length} working)` : "Core calm and ready"}
        </p>

        {/* Botanical drafting connectors around the core (wide screens) */}
        <svg className="pointer-events-none absolute inset-0 hidden h-full w-full sm:block" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {docks.map((d) => (
            <path
              key={d.agent}
              d={WIRE[d.agent]}
              stroke={d.working ? AGENT_HEX[d.agent] : "#96b885"}
              strokeOpacity={d.working ? 0.72 : 0.24}
              strokeWidth={1}
              strokeDasharray={d.working ? undefined : "2 4"}
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          ))}
        </svg>
        {docks.map((d) => (
          <DockCard key={d.agent} d={d} className={cn("absolute m-3 hidden sm:flex", SPOT[d.agent])} />
        ))}

        <p className="hud-label absolute inset-x-0 bottom-3.5 flex flex-wrap justify-center gap-x-4 gap-y-1 px-4 text-muted">
          {readout.map((r) => (
            <span key={r} className="whitespace-nowrap">
              {r}
            </span>
          ))}
        </p>
      </div>

      {/* Docks as a row (phone) */}
      <div className="grid grid-cols-2 gap-1.5 border-t border-line p-2.5 sm:hidden">
        {docks.map((d) => (
          <DockCard key={d.agent} d={d} className="max-w-none" />
        ))}
      </div>
    </section>
  );
}
