"use client";

import { Clock3, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

const clock = (minute: number) =>
  [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, "0")).join(":");

const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

export function QuickBlock({
  day,
  now,
  tz,
  goals = [],
  defaultOpen = false,
}: {
  day: string;
  now: string;
  tz: string;
  goals?: { id: string; title: string }[];
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [title, setTitle] = useState("");
  const [goalId, setGoalId] = useState("");
  const [start, setStart] = useState(() => {
    if (!defaultOpen) return "";
    const next = Math.ceil(minutes(now) / 5) * 5;
    return next < 1440 ? clock(next) : now;
  });
  const startEdited = useRef(false);
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const fold = rootRef.current?.closest("details");
    if (!fold) return;
    const onToggle = () => {
      if (!fold.open || startEdited.current) return;
      const current = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
      const next = Math.ceil(Math.max(minutes(current), minutes(now)) / 5) * 5;
      setStart(next < 1440 ? clock(next) : current);
    };
    fold.addEventListener("toggle", onToggle);
    return () => fold.removeEventListener("toggle", onToggle);
  }, [now, tz]);
  const [length, setLength] = useState(25);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [saved, setSaved] = useState("");
  const end = minutes(start) + length;

  function toggle() {
    if (!open) {
      const current = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format();
      const next = Math.ceil(Math.max(minutes(current), minutes(now)) / 5) * 5;
      if (!start) setStart(next < 1440 ? clock(next) : current);
      setSaved("");
    }
    setOpen(!open);
  }

  function resetError() {
    setError("");
    setSuggestion("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    resetError();
    setSaving(true);
    try {
      const response = await fetch("/api/plan/quick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day, start, title, length, goalId: goalId || undefined }),
      });
      const result = await response.json();
      if (!response.ok) {
        setSuggestion(result?.suggestion ?? "");
        setError(result?.error ?? "Could not save. Refresh Today and try again.");
        return;
      }
      setSaved(result.warning ?? `Added ${result.block.start} to ${result.block.end} on your timeline.`);
      setTitle("");
      setGoalId("");
      setStart(result.block.end);
      setOpen(false);
      router.refresh();
    } catch {
      setError("Could not confirm. Check Today before retrying.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section ref={rootRef} className="rounded-[14px] border border-line bg-white/[0.02] px-4">
      <button type="button" aria-expanded={open} disabled={saving} onClick={toggle}
        className="group flex min-h-12 w-full items-center gap-3 py-2 text-left text-sm font-medium text-text hover:text-hud">
        <Clock3 size={17} className="text-hud" />
        Add one time block
        <Plus size={18} className={`ml-auto motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-110 ${open ? "rotate-45" : ""}`} />
      </button>
      <p role="status" className="text-sm text-muted empty:hidden">{saved}</p>
      {open && (
        <form onSubmit={save} className="pb-4">
          <fieldset disabled={saving} className="min-w-0 space-y-4">
            <label className="block text-sm text-muted">
              Focus on
              <input required maxLength={200} placeholder="Write the first draft" value={title} onChange={e => setTitle(e.target.value)}
                className="mt-1 block h-11 w-full rounded-xl border border-line bg-black/30 px-3 text-base text-text placeholder:text-faint" />
            </label>
            {goals.length > 0 && (
              <label className="block text-sm text-muted">
                Goal (optional)
                <select value={goalId} onChange={e => setGoalId(e.target.value)}
                  className="mt-1 block h-11 w-full rounded-xl border border-line bg-black/30 px-3 text-base text-text">
                  <option value="">No goal linked</option>
                  {goals.map(g => (
                    <option key={g.id} value={g.id}>{g.title}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm text-muted">
                Start time
                <input aria-label="Start time" required type="time" value={start} onChange={e => { startEdited.current = true; resetError(); setStart(e.target.value); }}
                  className="mt-1 block h-11 rounded-xl border border-line bg-black/30 px-3 text-base text-text [color-scheme:dark]" />
              </label>
              <fieldset className="min-w-0 grow">
                <legend className="mb-1 text-sm text-muted">Duration</legend>
                <div className="grid grid-cols-4 gap-1">
                  {[15, 25, 45, 60].map(n => (
                    <button key={n} type="button" aria-pressed={length === n} onClick={() => { resetError(); setLength(n); }}
                      className="min-h-11 rounded-xl border border-line px-2 text-sm text-muted hover:border-hud aria-pressed:border-hud aria-pressed:bg-hud/15 aria-pressed:text-hud motion-safe:transition-transform motion-safe:active:scale-95">
                      {n} min
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted" aria-live="polite">
                {start && (end <= 1439 ? `Ends at ${clock(end)}` : "Choose an earlier time")}
                <span className="block text-xs">{tz}</span>
              </span>
              <button type="submit" disabled={!title.trim() || !start || end > 1439}
                className="min-h-11 shrink-0 rounded-xl bg-text px-5 font-semibold text-bg disabled:opacity-60 motion-safe:transition-transform motion-safe:enabled:hover:-translate-y-0.5 motion-safe:active:scale-95">
                {saving ? "Saving…" : "Add block"}
              </button>
            </div>
            {error && <p role="alert" className="text-sm text-warn">
              {error} {suggestion && <button type="button" onClick={() => { setStart(suggestion); resetError(); }}
                className="min-h-10 underline underline-offset-4 hover:text-text">Use {suggestion}</button>}
            </p>}
          </fieldset>
        </form>
      )}
    </section>
  );
}
