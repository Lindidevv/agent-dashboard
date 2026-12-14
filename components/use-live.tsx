"use client";
import { StatusPill } from "./kit";
import { useEffect, useState, useCallback } from "react";
import type { Snapshot } from "@/lib/control";

type State<T> = { data?: T; last?: number; failures: number };
type Channel = { listeners: Set<(value: State<unknown>) => void>; refresh: () => void; dispose: () => void };
const channels = new Map<string, Channel>();

function start(url: string, delay: number): Channel {
  const listeners: Channel["listeners"] = new Set();
  let state: State<unknown> = { failures: 0 };
  let timer: ReturnType<typeof setTimeout>;
  let controller: AbortController | undefined;
  let queued = false;
  const refresh = async () => {
    clearTimeout(timer);
    if (document.hidden || !listeners.size) return;
    if (controller) {
      queued = true;
      return;
    }
    controller = new AbortController();
    const stop = setTimeout(() => controller?.abort(), 9000);
    try {
      if (!navigator.onLine) throw Error();
      const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!data || typeof data !== "object") throw Error();
      state = { data, last: Date.now(), failures: 0 };
    } catch {
      state = { ...state, failures: navigator.onLine ? state.failures + 1 : 2 };
    } finally {
      clearTimeout(stop);
      controller = undefined;
      listeners.forEach((fn) => fn(state));
      if (listeners.size) timer = setTimeout(refresh, queued ? 0 : delay);
      queued = false;
    }
  };
  const events = ["online", "offline", "pageshow", "focus"];
  events.forEach((e) => window.addEventListener(e, refresh));
  document.addEventListener("visibilitychange", refresh);
  return {
    listeners,
    refresh,
    dispose() {
      events.forEach((e) => window.removeEventListener(e, refresh));
      document.removeEventListener("visibilitychange", refresh);
      clearTimeout(timer);
      controller?.abort();
    },
  };
}

export function useLive<T>(url: string, delay = 4000) {
  const [state, setState] = useState<State<T> & { url?: string }>({ failures: 0 });
  useEffect(() => {
    const channel = channels.get(url) ?? start(url, delay);
    channels.set(url, channel);
    const receive = (value: State<unknown>) => setState({ ...(value as State<T>), url });
    channel.listeners.add(receive);
    channel.refresh();
    return () => {
      channel.listeners.delete(receive);
      if (!channel.listeners.size) {
        channel.dispose();
        channels.delete(url);
      }
    };
  }, [url, delay]);
  const retry = useCallback(() => channels.get(url)?.refresh(), [url]);
  return { data: state.url === url ? state.data : undefined, last: state.last, stale: state.failures >= 2, retry };
}
export const useFleet = () => useLive<Snapshot>("/api/chats/live");
export function Freshness({ live }: { live: { last?: number; stale: boolean; retry: () => void } }) {
  return (
    <div role="status" className={`flex items-center gap-2 text-xs ${live.stale ? "text-warn" : "text-muted"}`}>
      <StatusPill tone={live.stale ? "warn" : live.last ? "ok" : "neutral"}>
        {live.stale ? "Stale" : live.last ? "Live" : "Connecting"}
      </StatusPill>
      {live.last && <span>Updated {new Date(live.last).toLocaleTimeString()}</span>}
      {live.stale && (
        <button className="min-h-11 px-2 underline" onClick={live.retry}>
          Retry
        </button>
      )}
    </div>
  );
}
