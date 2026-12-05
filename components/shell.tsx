"use client";

import { Bot, CalendarDays, ChevronRight, Globe, GraduationCap, HeartHandshake, House, Inbox, LayoutGrid, MessageSquare, Mic, ScanFace, Search, Settings, Sparkles, Swords, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AgentLogo } from "@/components/agent-logo";
import { FocusBar } from "@/components/coach";
import { NebulaCard, Orb } from "@/components/orb";
// Loaded after the page is up (palette, reckoning) or when first opened (voice, composer), so every
// page's first load doesn't carry them.
const CommandPalette = dynamic(() => import("@/components/command-palette").then((m) => m.CommandPalette), { ssr: false });
const ReckoningGate = dynamic(() => import("@/components/reckoning-gate").then((m) => m.ReckoningGate), { ssr: false });
const VoiceMode = dynamic(() => import("@/components/voice-mode").then((m) => m.VoiceMode), { ssr: false, loading: () => <div className="h-40" aria-busy="true" /> });
const Composer = dynamic(() => import("@/components/composer").then((m) => m.Composer), { ssr: false, loading: () => <div className="h-40" aria-busy="true" /> });
// The same event command-palette listens for (its OPEN_PALETTE), without pulling the palette in.
const openPalette = () => window.dispatchEvent(new Event("agentic:open-palette"));
import { AGENT_HEX, AGENT_LABELS, type AgentKey } from "@/lib/agents";
import { cn } from "@/lib/utils";

// The OS frame: sidebar on desktop, top bar + thumb tab bar on the phone, and the Talk sheet that
// any screen can open. Sections appear here as they ship (NAV is the single list).

type NavItem = { href: string; label: string; icon: typeof House; badge?: boolean };

export const WORKSPACE: NavItem[] = [
  { href: "/", label: "Home", icon: House },
  { href: "/inbox", label: "Inbox", icon: Inbox, badge: true },
  { href: "/room", label: "Room", icon: Swords },
  { href: "/chat", label: "Chats", icon: MessageSquare },
  { href: "/calendar", label: "Today", icon: CalendarDays },
  { href: "/mirror", label: "Mirror", icon: ScanFace },
  { href: "/goals", label: "Goals", icon: Sparkles },
  { href: "/buddy", label: "Buddy", icon: HeartHandshake },
  { href: "/memory", label: "Memory", icon: Sparkles },
  { href: "/learning", label: "Learning", icon: GraduationCap },
];
export const TOOLS: NavItem[] = [
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/website", label: "Website", icon: Globe },
];
// Sections still being built in this release stay out of the nav until they exist.
const LIVE = new Set(["/", "/inbox", "/room", "/chat", "/calendar", "/mirror", "/goals", "/buddy", "/memory", "/learning", "/website", "/agents", "/settings", "/more"]);

// The coding-agent sections are the owner's alone; other accounts never see them.
const OWNER_ONLY = new Set(["/", "/inbox", "/room", "/chat", "/agents", "/website"]);
export type Me = { owner: boolean; name: string; setup?: boolean } | null;
const visible = (owner: boolean) => (i: NavItem) => LIVE.has(i.href) && (owner || !OWNER_ONLY.has(i.href));

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

// Badge count + which agents are working, polled once a minute (every 10 s while something runs).
function useSystem(enabled: boolean) {
  const [s, setS] = useState<{ count: number; working: AgentKey[] }>({ count: 0, working: [] });
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      clearTimeout(timer);
      // Nothing is polled while the tab is hidden; coming back refreshes at once.
      if (document.hidden) return;
      const b = await fetch("/api/inbox?count=1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (stop) return;
      const next = { count: typeof b?.count === "number" ? b.count : 0, working: Array.isArray(b?.working) ? (b.working as AgentKey[]) : [] };
      setS(next);
      timer = setTimeout(load, next.working.length ? 10_000 : 60_000);
    };
    const onVisible = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", onVisible);
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  return s;
}

function TalkSheet({ open, onClose, owner }: { open: boolean; onClose: () => void; owner: boolean }) {
  const [mode, setMode] = useState<"talk" | "chat">("talk");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="Talk to an agent">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/65 backdrop-blur-sm" />
      <div className="rise panel brackets relative max-h-[92dvh] w-full max-w-lg overflow-x-hidden overflow-y-auto rounded-b-none bg-bg-raised/95 px-5 pt-4 pb-[calc(20px+env(safe-area-inset-bottom))] [overscroll-behavior:contain] lg:rounded-[var(--radius-panel)] lg:pb-6">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 lg:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-[-0.02em]">{mode === "talk" ? "Talk to the Core" : "Start a chat"}</h2>
          <div className="flex items-center gap-2">
            {owner && (
            <div className="flex rounded-[12px] border border-line p-0.5 text-[13px]" role="tablist" aria-label="Talk or start a chat">
              {(
                [
                  ["talk", "Talk"],
                  ["chat", "New chat"],
                ] as const
              ).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={cn("h-8 rounded-[9px] px-3 transition-colors duration-200", mode === k ? "bg-text text-bg" : "text-muted hover:text-text")}>
                  {l}
                </button>
              ))}
            </div>
            )}
            <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-xl text-muted hover:bg-white/5 hover:text-text">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        {mode === "talk" || !owner ? <VoiceMode onDone={onClose} /> : <Composer onStarted={onClose} />}
      </div>
    </div>
  );
}

function SideLink({ item, path, count }: { item: NavItem; path: string; count: number }) {
  const on = isActive(path, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={on ? "page" : undefined}
      className={cn(
        "relative flex h-10 items-center gap-3 rounded-[11px] px-3 text-sm transition-colors duration-200",
        on ? "bg-white/[0.06] text-text shadow-[0_1px_0_rgb(255_255_255/0.06)_inset,0_0_0_1px_rgb(255_255_255/0.05)_inset]" : "text-muted hover:bg-white/[0.03] hover:text-text",
      )}
    >
      {on && <span className="absolute top-1/2 -left-4 h-4 w-[2px] -translate-y-1/2 rounded-full bg-hud shadow-[0_0_10px_var(--color-hud)]" aria-hidden />}
      <Icon className="h-[18px] w-[18px]" strokeWidth={on ? 2 : 1.75} />
      {item.label}
      {item.badge && count > 0 && <span className="tnum ml-auto rounded-md bg-hermes/15 px-1.5 py-0.5 font-mono text-[11px] text-hermes">{count}</span>}
    </Link>
  );
}

function Brand({ working, me }: { working: AgentKey[]; me: Me }) {
  return (
    <Link href={me?.owner ? "/" : "/calendar"} className="flex items-center gap-3 px-1">
      <span className="relative h-9 w-9 overflow-hidden rounded-[11px] bg-[url(/media/nebula-loop.webp)] bg-cover bg-center shadow-[0_0_0_1px_rgb(214_170_255/0.3)_inset]">
        <Orb state={working.length ? "thinking" : "idle"} className="absolute inset-[-3px]" />
      </span>
      <span className="leading-tight">
        <span className="block text-[16px] font-semibold tracking-[-0.03em]">Agentic OS</span>
        <span className="hud-label block !text-[9.5px]">{me?.owner ? "Lind · vps" : (me?.name ?? "")}</span>
      </span>
    </Link>
  );
}

export function Shell({ children, me }: { children: React.ReactNode; me: Me }) {
  const path = usePathname();
  const [talk, setTalk] = useState(false);
  const owner = !!me?.owner;
  const { count, working } = useSystem(owner);
  if (path === "/login" || path === "/signup" || !me) return <>{children}</>;

  const workspace = WORKSPACE.filter(visible(owner));
  const tools = TOOLS.filter(visible(owner));
  const crumb =
    [...WORKSPACE, ...TOOLS, { href: "/settings", label: "Settings", icon: Settings }].find((i) => isActive(path, i.href))?.label ??
    (path.startsWith("/jobs") || path.startsWith("/codex") || path === "/voice" ? "Chats" : path.startsWith("/agents/g") ? "Room" : path === "/more" ? "More" : path === "/focus" ? "Focus" : path === "/setup" ? "Setup" : "");

  return (
    <div className="min-h-dvh lg:pl-[248px]">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-line bg-[#09090c]/80 px-4 py-5 backdrop-blur-xl lg:flex">
        <Brand working={working} me={me} />
        <p className="hud-label mt-8 mb-2 px-3">Workspace</p>
        <nav className="flex flex-col gap-0.5">
          {workspace.map((i) => (
            <SideLink key={i.href} item={i} path={path} count={count} />
          ))}
        </nav>

        {/* The Orb: tap to talk; it shows who's working right now. */}
        <button onClick={() => setTalk(true)} className="group relative mt-6 block w-full text-left" aria-label="Talk to the Core">
          <NebulaCard state={working.length ? "thinking" : "idle"} className="h-[200px] w-full transition-transform duration-500 ease-[var(--ease-out-expo)] group-hover:scale-[1.015] group-active:scale-[0.985]">
            <span className="hud-label absolute top-3 left-3 flex items-center gap-1.5 !text-[9.5px]">
              <span className={cn("h-1.5 w-1.5 rounded-full", working.length ? "bg-ok shadow-[0_0_8px_var(--color-ok)]" : "bg-hermes/70")} />
              {working.length ? `${working.length} working` : "core idle"}
            </span>
            {working.length > 0 && (
              <span className="absolute top-2.5 right-3 flex -space-x-1.5">
                {working.map((a) => (
                  <AgentLogo key={a} agent={a} size="xs" state="working" title={AGENT_LABELS[a]} />
                ))}
              </span>
            )}
            <span className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-[10px] border border-white/10 bg-black/45 px-3 py-2 text-xs text-text backdrop-blur-md transition-colors group-hover:border-white/20">
              <Mic className="h-3.5 w-3.5 text-hermes" /> Ask me anything
              <kbd className="ml-auto font-mono text-[10px] text-faint">voice</kbd>
            </span>
          </NebulaCard>
        </button>

        {tools.length > 0 && (
          <>
            <p className="hud-label mt-6 mb-2 px-3">Tools</p>
            <nav className="flex flex-col gap-0.5">
              {tools.map((i) => (
                <SideLink key={i.href} item={i} path={path} count={count} />
              ))}
            </nav>
          </>
        )}

        <div className="mt-auto border-t border-line pt-3">
          <SideLink item={{ href: "/settings", label: "Settings", icon: Settings }} path={path} count={0} />
          <div className="mt-2 flex items-center gap-3 px-3 py-2">
            <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-[linear-gradient(135deg,var(--color-claude),var(--color-hermes))] text-sm font-semibold text-bg">{(me.name || "?").slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm">{me.name}</span>
              <span className="block text-[11px] text-faint">Personal workspace</span>
            </span>
          </div>
        </div>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-20 border-b border-line bg-bg/75 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1180px] items-center gap-3 px-4 lg:px-8">
          <Link href={owner ? "/" : "/calendar"} className="relative h-8 w-8 overflow-hidden rounded-[10px] bg-[url(/media/nebula-loop.webp)] bg-cover bg-center shadow-[0_0_0_1px_rgb(214_170_255/0.3)_inset] lg:hidden" aria-label="Home">
            <Orb state={working.length ? "thinking" : "idle"} className="absolute inset-[-3px]" />
          </Link>
          <p className="font-mono text-[12px] tracking-[0.06em]">
            <span className="text-muted">agentic</span>
            <span className="px-1.5 text-faint">/</span>
            <span className="text-text">{(crumb || "vps").toLowerCase()}</span>
          </p>
          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={openPalette}
              aria-label="Search and commands"
              aria-keyshortcuts="Control+K Meta+K"
              className="flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-sm text-muted hover:bg-white/5 hover:text-text sm:border sm:border-line sm:pr-2 sm:pl-3"
            >
              <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded-[6px] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-faint sm:inline">⌘&nbsp;K</kbd>
            </button>
            {owner && (
              <Link href="/chat" className="hidden h-9 items-center gap-2 rounded-[10px] px-3 text-sm text-muted hover:bg-white/5 hover:text-text md:flex">
                <MessageSquare className="h-4 w-4" strokeWidth={1.75} /> Chats
              </Link>
            )}
            <button onClick={() => setTalk(true)} className="flex h-9 items-center gap-2 rounded-[10px] px-3 text-sm text-muted hover:bg-white/5 hover:text-text">
              <Mic className="h-4 w-4" strokeWidth={1.75} /> Voice
            </button>
          </div>
        </div>
      </header>

      {me.setup && path !== "/setup" && (
        <Link href="/setup" className="mx-auto mt-3 flex max-w-[1180px] items-center gap-2 px-4 text-sm text-hud lg:px-8">
          <span className="h-1.5 w-1.5 rounded-full bg-hud shadow-[0_0_8px_var(--color-hud)]" aria-hidden />
          Finish setting up your dashboard
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
      <FocusBar />

      <main id="main" tabIndex={-1} className="pb-tabbar mx-auto max-w-[1180px] min-w-0 overflow-x-clip px-4 pt-4 outline-none lg:px-8">
        {children}
      </main>
      <ReckoningGate />

      {/* Phone tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[#09090c]/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden" aria-label="Main">
        <div className="mx-auto grid max-w-md grid-cols-7 items-end px-1">
          {(owner
            ? [
                { href: "/", label: "Home", icon: House },
                { href: "/inbox", label: "Inbox", icon: Inbox, badge: true },
                { href: "/calendar", label: "Today", icon: CalendarDays },
              ]
            : [
                { href: "/calendar", label: "Today", icon: CalendarDays },
                { href: "/goals", label: "Goals", icon: Sparkles },
                { href: "/buddy", label: "Buddy", icon: HeartHandshake },
              ]
          ).map((i) => (
            <TabLink key={i.href} item={i} path={path} count={count} />
          ))}
          <div className="flex justify-center">
            <button
              onClick={() => setTalk(true)}
              aria-label="Talk to an agent"
              className="relative -mt-7 grid h-[60px] w-[60px] place-items-center overflow-hidden rounded-[18px] bg-black shadow-[0_0_0_1px_rgb(214_170_255/0.35)_inset,0_14px_30px_-10px_rgb(160_90_255/0.6)]"
            >
              <span className="absolute inset-0 bg-[url(/media/nebula-loop.webp)] bg-cover bg-center opacity-80" aria-hidden />
              <Orb state={working.length ? "thinking" : "idle"} className="absolute inset-[-6px]" />
            </button>
          </div>
          {[
            owner ? { href: "/room", label: "Room", icon: Swords } : { href: "/memory", label: "Memory", icon: Sparkles },
            { href: "/learning", label: "Learning", icon: GraduationCap },
            { href: "/more", label: "More", icon: LayoutGrid },
          ].map((i) => (
            <TabLink key={i.href} item={i} path={path} count={count} />
          ))}
        </div>
      </nav>

      <TalkSheet open={talk} onClose={() => setTalk(false)} owner={owner} />
      <CommandPalette nav={[...WORKSPACE, ...TOOLS, { href: "/settings", label: "Settings", icon: Settings }].filter(visible(owner))} onTalk={() => setTalk(true)} />
    </div>
  );
}

function TabLink({ item, path, count }: { item: NavItem; path: string; count: number }) {
  const on = isActive(path, item.href);
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={on ? "page" : undefined} className={cn("relative flex flex-col items-center gap-1 py-2.5 text-[11px]", on ? "text-text" : "text-faint")}>
      {on && <span className="absolute top-0 h-[2px] w-6 rounded-full bg-hud shadow-[0_0_10px_var(--color-hud)]" aria-hidden />}
      <Icon className="h-[22px] w-[22px]" strokeWidth={on ? 2 : 1.6} />
      {item.label}
      {item.badge && count > 0 && (
        <span className="tnum absolute top-1 left-1/2 ml-2 min-w-4 rounded-md bg-hermes px-1 text-center font-mono text-[10px] leading-4 font-semibold text-bg">{count > 99 ? "99+" : count}</span>
      )}
    </Link>
  );
}

// "More" page content on the phone: everything that isn't in the tab bar, as thumb-sized tiles.
export function MoreLinks({ owner }: { owner: boolean }) {
  const inTabs = owner ? ["/", "/inbox", "/calendar", "/room", "/learning"] : ["/calendar", "/goals", "/buddy", "/memory", "/learning"];
  const items = [...WORKSPACE, ...TOOLS, { href: "/settings", label: "Settings", icon: Settings }].filter((i) => visible(owner)(i) && !inTabs.includes(i.href));
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((i) => {
        const Icon = i.icon;
        return (
          <Link key={i.href} href={i.href} className="panel group flex min-h-[96px] flex-col justify-between !rounded-[16px] p-4 transition-colors hover:border-line-hi hover:bg-white/[0.04]">
            <Icon className="h-5 w-5 text-hud" strokeWidth={1.75} aria-hidden />
            <span className="flex items-center justify-between text-[15px] font-medium">
              {i.label}
              <ChevronRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        );
      })}
      <button onClick={openPalette} className="panel group col-span-2 flex min-h-14 items-center gap-3 !rounded-[16px] px-4 text-left text-sm text-muted hover:text-text">
        <Search className="h-4 w-4 text-hud" aria-hidden /> Search everything or type a command…
      </button>
    </div>
  );
}
