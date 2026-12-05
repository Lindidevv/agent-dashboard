"use client";

import { Check, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Goal } from "@/lib/goals";

// The three things on a goal's page he changes most: the weekly focus target, the due date and the next
// action. It reads the whole list fresh and saves it back with this goal changed, so an edit made
// elsewhere a minute ago isn't overwritten.
export function GoalQuickEdit({ goal }: { goal: Goal }) {
  const router = useRouter();
  const [hours, setHours] = useState(goal.weeklyMin ? String(Math.round((goal.weeklyMin / 60) * 10) / 10) : "");
  const [due, setDue] = useState(goal.due ?? "");
  const [next, setNext] = useState(goal.next);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const list = (await (await fetch("/api/goals")).json().catch(() => null))?.goals as Goal[] | undefined;
      if (!Array.isArray(list) || !list.some((g) => g?.id === goal.id)) throw new Error("This goal isn't in the list any more. Reload the page.");
      const h = Number(hours);
      const changed = list.map((g) => (g.id === goal.id ? { ...g, weeklyMin: hours.trim() && h > 0 ? Math.round(h * 60) : undefined, due: due || undefined, next: next.trim() } : g));
      const res = await fetch("/api/goals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ goals: changed }) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? `error ${res.status}`);
      setMsg({ ok: true, text: "Saved." });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That didn't save." });
    } finally {
      setBusy(false);
    }
  }

  const field = "h-11 w-full rounded-[11px] border border-line bg-black/30 px-3 text-[15px] placeholder:text-faint";
  return (
    <form onSubmit={(e) => void save(e)} className="grid gap-3 sm:grid-cols-[120px_170px_1fr_auto] sm:items-end">
      <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
        Hours a week
        <input type="number" inputMode="decimal" min={0} max={80} step={0.5} name="weekly-hours" autoComplete="off" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="6" className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
        Due
        <input type="date" name="due" autoComplete="off" value={due} onChange={(e) => setDue(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
        Next action
        <input type="text" name="next-action" autoComplete="off" maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} placeholder="The very next concrete step…" className={field} />
      </label>
      <button type="submit" disabled={busy} className="press flex h-11 items-center justify-center gap-2 rounded-[12px] bg-text px-4 text-[14px] font-semibold text-bg disabled:opacity-50">
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save
      </button>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-[13px] text-ok sm:col-span-4" : "text-[13px] text-bad sm:col-span-4"}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
