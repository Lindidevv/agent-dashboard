"use client";
import { AgentLogo } from "./agent-logo";
import { StatusPill } from "./kit";
import { useState, useEffect } from "react";
import Link from "next/link";
import { Plus, ChevronRight, Search, Activity } from "lucide-react";
import { AGENT_LABELS, AGENT_HEX, type TaskAgent } from "@/lib/agents";
import type { Snapshot } from "@/lib/control";
import type { LiveChat } from "@/lib/chat-live";
import { Freshness, useFleet } from "./use-live";
import { openPalette } from "./command-palette";

const tabs = ["Active", "Approvals", "Blocked", "Completed", "History"] as const;
const button = "press min-h-11 rounded-xl border border-line-hi px-3 text-sm font-medium hover:bg-white/5 disabled:opacity-40";
const duration = (n: number) => (n < 60 ? n + "s" : Math.floor(n / 60) + "m " + (n % 60) + "s");

function group(c: LiveChat) {
  if (c.approval) return "Approvals";
  if (["failed", "cancelled"].includes(c.status)) return "Blocked";
  if (["waiting", "closed"].includes(c.status)) return "Completed";
  return "Active";
}

export function ControlCenter({ initial }: { initial: Snapshot }) {
  const live = useFleet();
  const data = live.data ?? initial;
  const [tab, select] = useState<(typeof tabs)[number]>(initial.chats.some((c) => c.approval) ? "Approvals" : "Active");
  const [pending, setPending] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; revision?: string }>();
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState("");
  const { resources: r, heartbeat: h } = data;
  useEffect(() => {
    if (!receipt) return;
    const waiting = receipt.revision
      ? data.chats.some((c) => c.id === receipt.id && c.updatedAt === receipt.revision)
      : data.failed.includes(receipt.id);
    if (!waiting) {
      setReceipt(undefined);
      setNote("");
    }
  }, [receipt, data]);
  const asleep = live.stale || !h.at || Date.parse(data.at) - Date.parse(h.at) > 30000;
  const items = data.chats.filter((c) => group(c) === tab);
  async function act(action: string, id: string, revision?: string) {
    const key = action + id + revision;
    if (action !== "retry" && confirm !== key) {
      setConfirm(key);
      setNote("");
      return;
    }
    setPending(id);
    setConfirm("");
    setNote("");
    try {
      const res = await fetch("/api/chats/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, revision, action }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw Error((await res.json()).error);
      setReceipt({ id, revision });
      setNote("Request accepted. Waiting for the runner.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not send. Refresh before retrying.");
    } finally {
      setPending("");
      live.retry();
    }
  }
  function action(c: LiveChat, name: string, label: string) {
    const asking = confirm === name + c.id + c.updatedAt;
    return (
      <button
        disabled={!!pending || live.stale || receipt?.id === c.id}
        className={
          name === "stop"
            ? "press min-h-11 rounded-full border border-bad/70 px-4 text-sm text-bad hover:bg-bad/10"
            : button + (asking ? " bg-text text-bg" : name === "approve" ? " text-ok" : "")
        }
        onClick={() => act(name, c.id, c.updatedAt)}
      >
        {asking ? "Confirm " + label.toLowerCase() : label}
      </button>
    );
  }
  return (
    <section aria-label="Agent command center" className="panel mb-7 scroll-mt-32 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div>
          <h2 className="mb-1 text-xl font-semibold tracking-tight">Command center</h2>
          <Freshness live={live} />
        </div>
        <div className="flex gap-2">
          <button className={button} onClick={openPalette} aria-label="Search across the dashboard">
            <Search size={17} />
          </button>
          <Link className="press flex min-h-11 items-center gap-2 rounded-full bg-text px-4 text-sm font-semibold text-bg" href="/voice">
            <Plus size={16} />
            New chat
          </Link>
        </div>
      </div>
      <div className="mx-4 mb-4 grid grid-cols-2 gap-x-5 gap-y-3 sm:mx-6 sm:grid-cols-4">
        {(
          [
            ["CPU", r.cpu],
            ["Memory", r.ram],
            ["Disk used", r.disk],
            ["I/O pressure", r.pressure],
          ] as const
        ).map(([label, v]) => (
          <div key={label}>
            <p className="flex justify-between text-xs text-muted">
              {label}
              <span className="font-mono text-text">{v == null ? "—" : v + "%"}</span>
            </p>
            <div className="mt-2 h-1 rounded-full bg-white/10">
              <div
                style={{ width: (v ?? 0) + "%" }}
                className={`h-full rounded-full ${(v ?? 0) >= (label === "I/O pressure" ? 50 : 90) ? "bg-warn" : "bg-hud"}`}
              />
            </div>
          </div>
        ))}
      </div>
      <p className="mx-4 mb-3 flex items-center gap-2 text-xs text-muted sm:mx-6">
        <Activity size={14} />
        {live.stale
          ? "Runner status unavailable"
          : h.draining
            ? "Draining for release"
            : asleep
              ? "Runner heartbeat missing"
              : `Runner online · ${h.active?.length ?? 0} slot${h.active?.length === 1 ? "" : "s"} in use`}
      </p>
      {!!h.recovering && <p role="alert" className="p-4 text-warn">Retrying startup reads for {h.recovering} jobs. Repository sync is paused.</p>}
      {data.failed.map((id) => (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2 text-xs text-warn" key={id}>
          Undelivered request · {id}
          <button className={button} disabled={!!pending || live.stale || receipt?.id === id} onClick={() => act("retry", id)}>
            Retry delivery
          </button>
        </div>
      ))}
      <div className="flex gap-2 overflow-x-auto border-y border-line bg-black/15 px-4 py-2 sm:px-6">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            className={`min-h-11 shrink-0 rounded-full border px-3 text-sm ${tab === t ? "border-text bg-text text-bg" : "border-line-hi text-muted"}`}
            onClick={() => {
              select(t);
              setConfirm("");
            }}
          >
            {t}{" "}
            <span className="font-mono text-xs">{t === "History" ? data.history.length : data.chats.filter((c) => group(c) === t).length}</span>
          </button>
        ))}
      </div>
      {note && (
        <p role="status" className="px-4 py-3 text-sm text-hud">
          {note}
        </p>
      )}
      {tab === "History" ? (
        <div className="max-h-96 overflow-auto">
          <p className="p-4 text-xs text-muted">Latest 50 finished turns · duration and reported cost</p>
          {data.history.map((t, i) => (
            <Link href={"/jobs/" + t.id} key={t.id + t.end + i} className="block border-t border-line px-4 py-3 hover:bg-white/5">
              <p className="truncate text-sm">{t.title}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <AgentLogo agent={t.agent} size="xs" /> {AGENT_LABELS[t.agent]} · {t.end.slice(0, 10)}{" "}
                <StatusPill tone={t.ok ? "ok" : "bad"}>{t.ok ? "Succeeded" : "Failed"}</StatusPill> · {duration(t.duration)} ·{" "}
                {t.cost == null ? "Cost unavailable" : "$" + t.cost.toFixed(3)}
              </p>
            </Link>
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="px-5 py-7 text-sm text-muted">
          {tab === "Active" ? "No turns running or queued." : tab === "Approvals" ? "No decisions waiting." : "Nothing here yet."}
        </p>
      ) : (
        items.map((c) => (
          <article key={c.id} className="border-b border-line p-4 last:border-0 sm:px-6">
            <Link href={"/jobs/" + c.id} className="block">
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <AgentLogo agent={c.agent as TaskAgent} size="sm" state={c.status === "running" ? "working" : "ready"} />
                <span style={{ color: AGENT_HEX[c.agent as TaskAgent] }}>{AGENT_LABELS[c.agent as TaskAgent]}</span>
                <span className="min-w-0 truncate">{c.repo}</span>
                <StatusPill tone={c.approval ? "warn" : group(c) === "Blocked" ? "bad" : group(c) === "Active" ? "live" : "neutral"}>
                  {c.interrupted
                    ? "Interrupted"
                    : c.approval
                      ? "Needs approval"
                      : c.status === "queued"
                        ? `Accepted · #${c.queue} for this agent`
                        : c.status === "waiting"
                          ? "Turn complete"
                          : c.status === "closed"
                            ? "Archived"
                            : c.status}
                </StatusPill>
              </p>
              <h3 className="my-1.5 flex items-center justify-between gap-2 font-medium">
                <span className="truncate">{c.title}</span>
                <ChevronRight size={16} />
              </h3>
              <p className={c.approval ? "whitespace-pre-wrap break-words text-sm text-warn" : "line-clamp-2 break-words text-sm text-muted"}>
                {c.approval ||
                  (c.status === "queued"
                    ? h.draining
                      ? "Waiting for the release to finish"
                      : asleep
                        ? "Waiting for runner connection"
                        : (c.queue ?? 0) > 1
                          ? "Waiting for earlier requests"
                          : "Waiting for an available " + c.agent + " slot"
                    : c.status === "running"
                      ? c.stepTitle || c.phase || c.last
                      : c.last)}
              </p>
            </Link>
            {c.total != null && (
              <progress
                className="mt-3 h-1 w-full accent-hud"
                aria-label="Steps complete"
                value={c.steps.filter((s) => s.status === "done").length}
                max={c.total}
              />
            )}
            {c.status === "running" && h.rssMiB?.[c.agent] != null && (
              <p className="mt-1 text-xs text-muted">Agent process · {h.rssMiB[c.agent]} MiB</p>
            )}
            {c.saved&&<details className="my-2 text-sm"><summary className="cursor-pointer py-3 text-hud">Review saved reply</summary><p className="whitespace-pre-wrap break-words">{c.saved}</p></details>}
            <details className="mt-1 text-xs text-muted">
              <summary className="cursor-pointer py-3">
                {c.files} files touched · {c.commands} commands
              </summary>
              {c.paths.map((path) => (
                <p key={path} className="break-all font-mono">
                  {path}
                </p>
              ))}
              <p className="break-words">{c.last || "No activity yet"}</p>
            </details>
            <div className="flex scroll-mb-28 flex-wrap items-center gap-2">
              {c.canControl &&
                (c.approval ? (
                  <>
                    {action(c, "approve", "Approve")}
                    {action(c, "decline", "Decline")}
                  </>
                ) : group(c) === "Blocked" ? (
                  action(c, "resume", c.saved?"Send saved reply":"Resume")
                ) : ["running", "queued"].includes(c.status) ? (
                  action(c, "stop", "Stop")
                ) : null)}
              <Link className="inline-flex min-h-11 items-center px-2 text-sm text-hud" href={"/jobs/" + c.id}>
                {c.status === "waiting" ? "Reply" : "Open chat"}
              </Link>
              {confirm.endsWith(c.id + c.updatedAt) && (
                <button className={button} onClick={() => setConfirm("")}>
                  Cancel
                </button>
              )}
            </div>
          </article>
        ))
      )}
    </section>
  );
}
