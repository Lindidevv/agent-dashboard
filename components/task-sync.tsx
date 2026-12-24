"use client";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { useLive, Freshness } from "./use-live";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

type Status = { connected: boolean; at?: string; retryAt?: number; errors: string[]; linked: number; total: number; openLinked?: number; openTotal?: number };

export function TaskSync() {
  const router = useRouter();
  const live = useLive<Status>("/api/tasks/sync", 30000);
  const status = live.data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function sync() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/tasks/sync", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn’t sync tasks.");
      if (body.busy) setError("Sync is already running in the background.");
      live.retry();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!status?.connected) return null;
  const hasIssue = !!error || status.errors.length > 0;
  const linked = status.openTotal !== undefined ? `${status.openLinked}/${status.openTotal} open synced` : `${status.linked}/${status.total} linked`;
  const checkedAt = status.at ? new Date(status.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "pending";
  const pausedUntil = status.retryAt ? new Date(status.retryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <div className="mt-3 rounded-[14px] border border-line bg-white/[0.02] px-4 py-2.5 text-xs">
      {live.stale && <Freshness live={live} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-muted">
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", hasIssue ? "bg-warn" : "bg-ok")} aria-hidden />
          <span className="text-text font-medium">TickTick</span>
          <span>· {linked}</span>
          <span className="tnum text-faint">· {pausedUntil ? `retry at ${pausedUntil}` : checkedAt}</span>
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void sync()}
          className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] border border-line px-2.5 text-xs text-muted hover:border-line-hi hover:text-text disabled:opacity-50"
        >
          <RefreshCw className={cn("h-3 w-3", busy && "animate-spin")} aria-hidden />
          {busy ? "Syncing…" : "Sync now"}
        </button>
      </div>
      {hasIssue && (
        <p role="status" className="mt-1.5 text-xs text-warn">
          {error || status.errors[0]} Your tasks stay saved locally and retry automatically.
        </p>
      )}
    </div>
  );
}
