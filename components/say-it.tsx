"use client";

import { BookOpen, CalendarPlus, Check, Copy, Flag, LoaderCircle, Mic, Repeat, RotateCcw, Square, Target, TimerReset, ListTodo, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import type { SayDraft, SayItem, SayResult } from "@/lib/say";
import { cn } from "@/lib/utils";
import { useDictation } from "./transcribe-audio";

// "Say it" (v5.2): one mic for Today and Goals. Talk (or type) — "gym at 6 for an hour, finish the
// 383 pitch today, new goal: save 2k by March" — and it lands as time blocks, tasks, events and goals,
// each listed with its own Undo.
// v5.4: nothing is saved until he's seen it. What it heard comes back as cards — keep, rename, set the
// priority, or drop — with repeats of open tasks and vague ones unticked; "Add" saves the kept ones.
// v5.5: long dictations. A card carries the notes and steps he talked through. Whatever goes wrong, his
// words stay on screen: try again, make them one task, or save them to the journal. A failed
// transcription keeps the recording for another go.
// v6: every task card shows how long it takes (his words, or Sol's guess, editable), and saving anything
// for today offers the editable Plan my day review instead of automatically fitting blocks.

const ICON = { task: ListTodo, block: TimerReset, event: CalendarPlus, goal: Target, habit: Repeat } as const;
const PRIORITY = [
  { label: "None", tone: "text-faint" },
  { label: "Low", tone: "text-codex" },
  { label: "Medium", tone: "text-warn" },
  { label: "High", tone: "text-bad" },
] as const;
type Card = SayDraft & { keep: boolean };

// One line of detail under a card's title: when and how big.
function detail(it: SayItem, today: string): string {
  const day = (d: string) => (d === today ? "today" : d);
  if (it.kind === "task") return [day(it.day), it.due ? `due ${it.due.replace("T", " ")}` : ""].filter(Boolean).join(" · ");
  if (it.kind === "block") return `${day(it.day)}${it.start ? ` at ${it.start} · pinned` : " · next free time"}`;
  if (it.kind === "event") return `${day(it.date)}${it.start ? ` ${it.start}${it.end ? `–${it.end}` : ""}` : " · all day"}`;
  if (it.kind === "goal") return [it.horizon, it.due ? `by ${it.due}` : "", it.next ? `next: ${it.next}` : ""].filter(Boolean).join(" · ");
  return `${it.target}${it.unit ? ` ${it.unit}` : ""} · ${it.days.length ? `${it.days.length} days a week` : "every day"}`;
}

export function SayIt({ placeholder = "Gym at 6 for an hour, finish the 383 pitch today, new goal…", from = "today" }: { placeholder?: string; from?: "today" | "goals" }) {
  const router = useRouter();
  const transcriptId = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "sorting">("");
  const [heard, setHeard] = useState("");
  const [missed, setMissed] = useState(""); // what the sort left out, said out loud
  const saveId = useRef("");
  const [transcript, setTranscript] = useState<string | null>(null);
  const [results, setResults] = useState<(SayResult & { undone?: boolean })[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const today = new Date().toLocaleDateString("en-CA");
  const [err, setErr] = useState("");
  const [leftover, setLeftover] = useState(""); // his words, when they didn't become cards
  const [saved, setSaved] = useState(false);
  const [fit, setFit] = useState<{ state: "ready" | "busy" | "done" | "failed"; text: string } | null>(null);
  const voice = useDictation(setTranscript, { disabled: !!busy || transcript !== null, readyText: "Transcript ready to review." });
  const { mic } = voice;

  async function send(said: string) {
    if (!said.trim() || busy || voice.isBusy()) return;
    setBusy("sorting");
    setErr("");
    setSaved(false);
    try {
      const res = await fetch("/api/say", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: said, from }) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error ?? `error ${res.status}`);
      setHeard(out.heard ?? said);
      saveId.current = "";
      const left = (Array.isArray(out.leftOut) ? out.leftOut : []) as string[];
      setMissed(
        [left.length ? `Left out (not clearly in your words): ${left.join(", ")}.` : "", out.cut ? `The last ${out.cut} characters were past the limit and weren't read.` : ""]
          .filter(Boolean)
          .join(" "),
      );
      setResults([]);
      const drafts = (out.drafts ?? []) as SayDraft[];
      setCards(drafts.map((d) => ({ ...d, keep: !d.dupOf && !d.vague && !d.unsure })));
      setLeftover(drafts.length ? "" : said);
      if (!drafts.length) setErr("I couldn't pull a clear task out of that. Your words are below.");
      setText("");
    } catch (e) {
      setLeftover(said);
      setText("");
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  // Save the kept cards.
  async function add() {
    if (busy || voice.isBusy()) return;
    const items = cards.filter((c) => c.keep && c.item.title.trim()).map((c) => c.item);
    if (!items.length) return setCards([]);
    setBusy("sorting");
    setErr("");
    // Same id on a retry of the same save, so a dropped answer can't add everything twice.
    if (!saveId.current) saveId.current = crypto.randomUUID();
    try {
      const res = await fetch("/api/say", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, requestId: saveId.current }) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error ?? `error ${res.status}`);
      setResults(out.results ?? []);
      setCards([]);
      setMissed("");
      saveId.current = "";
      router.refresh();
      if (out.refit && from === "today") setFit({ state: "ready", text: "Saved. Review and edit the time blocks before adding them to your calendar." });
      else if (out.refit) void fitToday(heard);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  function reviewDay(note: string) {
    if (!note.trim()) return false;
    const handled = !window.dispatchEvent(new CustomEvent("today-plan-transcript", { detail: note, cancelable: true }));
    if (!handled) setErr("Open Plan my day and paste your transcript to review the times.");
    return handled;
  }

  // Sol fits the rest of today around what he just added (minutes on a long day). The saved items stay
  // whatever happens here; a failure only means the plan wasn't redrawn.
  async function fitToday(note: string) {
    setFit({ state: "busy", text: "Sol is fitting this into your day…" });
    try {
      const res = await fetch("/api/plan/fit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error === "changed" ? "Your plan changed meanwhile — tap Fit again." : (out?.summary ?? out?.error ?? `error ${res.status}`));
      const summary = out.summary ?? "No new time blocks were placed.";
      setFit(out.calendarError
        ? { state: "failed", text: "The plan was saved in Today, but it couldn't sync to Google Calendar." }
        : { state: "done", text: out.blocks ? `${out.blocks} block${out.blocks === 1 ? "" : "s"} placed. ${summary}` : summary });
      router.refresh();
    } catch (e) {
      setFit({ state: "failed", text: `Saved, but the day wasn't re-planned: ${e instanceof Error ? e.message : e}` });
    }
  }

  // His words as one task: the first sentence is the title, all of it the notes. A card, so he can rename it.
  function oneTask() {
    const first = leftover.split(/(?<=[.!?])\s/)[0].slice(0, 80).trim();
    setCards([{ item: { kind: "task", title: first, day: today, notes: leftover }, quote: "", keep: true }]);
    setHeard(leftover);
    setLeftover("");
    setErr("");
  }
  async function toJournal() {
    if (busy || voice.isBusy()) return;
    setBusy("sorting");
    setErr("");
    try {
      const res = await fetch("/api/journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: leftover }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Couldn't save that.");
      setLeftover("");
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  const edit = (i: number, patch: Partial<Card> & { title?: string; priority?: 0 | 1 | 2 | 3; notes?: string; steps?: string[]; minutes?: number }) =>
    setCards((cs) =>
      cs.map((c, k) => {
        if (k !== i) return c;
        const { title, priority, notes, steps, minutes, ...rest } = patch;
        const time = minutes === undefined ? {} : c.item.kind === "task" ? { estimateMin: minutes, estimateSaid: true } : c.item.kind === "block" ? { length: minutes } : {};
        const item = { ...c.item, ...time, ...(title !== undefined ? { title } : {}), ...(priority !== undefined && c.item.kind === "task" ? { priority } : {}), ...(notes !== undefined ? { notes } : {}), ...(steps !== undefined ? { steps } : {}) } as SayItem;
        return { ...c, ...rest, item };
      }),
    );

  async function undo(i: number) {
    const r = results[i];
    if (!r.undo) return;
    const res = await fetch("/api/say", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ undo: r.undo }) });
    const out = await res.json().catch(() => null);
    if (!res.ok && !out?.ok) return setErr(out?.error ?? "Couldn't undo that.");
    setResults((xs) => xs.map((x, k) => (k === i ? { ...x, undone: true, error: out?.error } : x)));
    router.refresh();
  }

  return (
    <section aria-label="Say it" className="panel overflow-hidden">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !voice.isBusy() && transcript === null) void send(text);
        }}
        className="flex items-center gap-2 p-2"
      >
        <button
          type="button"
          onClick={voice.toggle}
          disabled={!!busy || mic.starting || voice.transcribing || transcript !== null}
          aria-label={mic.recording ? "Stop recording" : "Say it"}
          className={cn(
            "press grid h-12 w-12 shrink-0 place-items-center rounded-[14px] transition-colors",
            mic.recording ? "bg-bad text-white" : "bg-hud/15 text-hud hover:bg-hud/25",
          )}
        >
          {(busy || mic.starting || voice.transcribing) && !mic.recording ? <LoaderCircle className="h-5 w-5 animate-spin" /> : mic.recording ? <Square className="h-4 w-4" fill="currentColor" /> : <Mic className="h-5 w-5" />}
        </button>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          readOnly={!!busy || voice.busy || transcript !== null}
          placeholder={mic.recording ? `Listening… ${mic.seconds}s — tap ■ when done` : voice.transcribing ? "Hearing you…" : busy === "sorting" ? "Sorting it into your day…" : placeholder}
          aria-label="Say or type tasks, blocks, events or goals"
          className="bare-field h-12 min-w-0 flex-1 bg-transparent px-1 text-[15px] placeholder:text-faint focus:outline-none"
        />
        {text.trim() && (
          <button type="submit" disabled={!!busy || voice.busy || transcript !== null} className="press h-10 shrink-0 rounded-[11px] bg-text px-3.5 text-sm font-medium text-bg">
            Add
          </button>
        )}
      </form>
      <p role="status" className="sr-only">{voice.status}</p>
      {(voice.error || err) && <p role="alert" className="border-t border-line px-4 py-2 text-[12.5px] text-bad">{voice.error || err}</p>}
      {voice.hasRetry && (
        <div className="border-t border-line px-4 py-2.5">
          <button type="button" onClick={voice.retry} disabled={!!busy || voice.busy || transcript !== null} className="press flex h-10 items-center gap-2 rounded-[11px] border border-line-hi px-3.5 text-[13.5px] disabled:opacity-50">
            <RotateCcw className="h-3.5 w-3.5" /> Retry transcription
          </button>
        </div>
      )}
      {transcript !== null && (
        <div className="border-t border-line p-3 sm:px-4">
          <label className="mb-1.5 block text-[13px] font-medium text-text" htmlFor={transcriptId}>Check your transcript</label>
          <textarea id={transcriptId} value={transcript} onChange={(e) => setTranscript(e.target.value)} rows={4} className="w-full rounded-[12px] border border-line bg-black/30 px-3 py-2.5 text-[14.5px] leading-relaxed" />
          <div className="mt-2 flex flex-wrap gap-2">
            {from === "today" && <button type="button" disabled={!!busy || !transcript.trim()} onClick={() => {
              if (reviewDay([text.trim(), transcript.trim()].filter(Boolean).join("\n"))) {
                setTranscript(null);
                setText("");
              }
            }} className="press h-11 rounded-[12px] bg-text px-3.5 text-sm font-semibold text-bg">Review in Plan my day</button>}
            <button type="button" disabled={!!busy || !transcript.trim()} onClick={() => { const spoken = transcript.trim(); if (!spoken) return; setTranscript(null); void send(text.trim() ? `${text.trim()}\n${spoken}` : spoken); }} className="press h-11 rounded-[12px] border border-line-hi px-3.5 text-sm">{from === "today" ? "Review individual tasks" : "Review tasks"}</button>
            <button type="button" onClick={() => setTranscript(null)} className="press h-11 rounded-[12px] border border-line-hi px-3.5 text-sm text-muted">Discard transcript</button>
          </div>
        </div>
      )}
      {saved && <p className="border-t border-line px-4 py-2 text-[12.5px] text-ok">Saved to today&apos;s journal.</p>}
      {leftover && (
        <div className="border-t border-line p-3 sm:px-4">
          <textarea value={leftover} onChange={(e) => setLeftover(e.target.value)} rows={5} aria-label="What you said" className="w-full rounded-[12px] border border-line bg-black/30 px-3 py-2.5 text-[14.5px] leading-relaxed" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={() => void send(leftover)} disabled={!!busy || voice.busy || transcript !== null || !leftover.trim()} className="press flex h-10 items-center gap-2 rounded-[11px] bg-text px-3.5 text-[13.5px] font-semibold text-bg disabled:opacity-50">
              <RotateCcw className="h-3.5 w-3.5" /> Try again
            </button>
            <button onClick={oneTask} disabled={!!busy || voice.busy || transcript !== null || !leftover.trim()} className="press flex h-10 items-center gap-2 rounded-[11px] border border-line-hi px-3.5 text-[13.5px] disabled:opacity-50">
              <ListTodo className="h-3.5 w-3.5" /> Make it one task
            </button>
            <button onClick={() => void toJournal()} disabled={!!busy || voice.busy || transcript !== null || !leftover.trim()} className="press flex h-10 items-center gap-2 rounded-[11px] border border-line-hi px-3.5 text-[13.5px] disabled:opacity-50">
              <BookOpen className="h-3.5 w-3.5" /> Save to journal
            </button>
          </div>
        </div>
      )}
      {cards.length > 0 && (
        <div className="border-t border-line px-3 py-3 sm:px-4">
          <p className="mb-2 line-clamp-2 px-1 text-[12px] text-faint">“{heard}”</p>
          {missed && <p className="mb-2 px-1 text-[12px] text-warn" role="status">{missed}</p>}
          <ul className="flex flex-col gap-2">
            {cards.map((c, i) => {
              const Icon = ICON[c.item.kind];
              const pr = c.item.kind === "task" ? (c.item.priority ?? 0) : null;
              return (
                <li key={i} className={cn("rounded-[12px] border p-2.5 transition-colors", c.keep ? "border-line-hi bg-white/[0.03]" : "border-line opacity-60")}>
                  <div className="flex items-center gap-2">
                    <button onClick={() => edit(i, { keep: !c.keep })} aria-pressed={c.keep} aria-label={c.keep ? "Don't add this" : "Add this"} className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full border", c.keep ? "border-ok bg-ok/20 text-ok" : "border-line-hi text-transparent")}>
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </button>
                    <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    <input type="text" autoComplete="off" value={c.item.title} onChange={(e) => edit(i, { title: e.target.value })} aria-label="Title" className="bare-field min-w-0 flex-1 bg-transparent text-[15px] focus:outline-none" />
                    {pr !== null && (
                      <button onClick={() => edit(i, { priority: ((pr + 1) % 4) as 0 | 1 | 2 | 3 })} aria-label={`Priority: ${PRIORITY[pr].label} — tap to change`} className={cn("flex h-7 shrink-0 items-center gap-1 rounded-[8px] border border-line px-2 text-[11.5px]", PRIORITY[pr].tone)}>
                        <Flag className="h-3 w-3" fill={pr ? "currentColor" : "none"} /> {PRIORITY[pr].label}
                      </button>
                    )}
                    <button onClick={() => setCards((cs) => cs.filter((_, k) => k !== i))} aria-label="Remove" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-faint hover:text-text">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[60px] text-[12px] text-faint">
                    {(c.item.kind === "task" || c.item.kind === "block") && (
                      <label className="flex items-center gap-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={5}
                          max={600}
                          step={5}
                          value={c.item.kind === "task" ? (c.item.estimateMin ?? 30) : c.item.length}
                          onChange={(e) => edit(i, { minutes: Math.max(5, Math.min(600, Number(e.target.value) || 5)) })}
                          aria-label="How many minutes it takes"
                          className="tnum h-7 w-[4.2rem] rounded-[7px] border border-line bg-black/30 px-1.5 text-[16px] text-text sm:text-[13px]"
                        />
                        min{c.item.kind === "task" && c.item.estimateSaid === false && <span className="text-warn"> · Sol&apos;s guess</span>}
                      </label>
                    )}
                    <span>{detail(c.item, today)}</span>
                  </div>
                  {"steps" in c.item && !!c.item.steps?.length && (
                    <ol className="mt-1.5 flex flex-col gap-0.5 pl-[60px]">
                      {c.item.steps.map((s, k) => (
                        <li key={k} className="flex items-center gap-1.5 text-[13px] text-muted">
                          <span className="tnum w-4 shrink-0 font-mono text-[11px] text-faint">{k + 1}</span>
                          <span className="min-w-0 flex-1">{s}</span>
                          <button onClick={() => edit(i, { steps: ("steps" in c.item ? (c.item.steps ?? []) : []).filter((_, n) => n !== k) })} aria-label={`Remove step: ${s}`} className="grid h-6 w-6 shrink-0 place-items-center text-faint hover:text-text">
                            <X className="h-3 w-3" />
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                  {"notes" in c.item && !!c.item.notes && (
                    <textarea value={c.item.notes} onChange={(e) => edit(i, { notes: e.target.value })} rows={Math.min(6, Math.ceil(c.item.notes.length / 60))} aria-label="Notes" className="bare-field mt-1.5 ml-[60px] w-[calc(100%-60px)] resize-none rounded-[8px] bg-black/20 px-2 py-1.5 text-[13px] leading-relaxed text-muted focus:outline-none" />
                  )}
                  {c.unsure && !c.dupOf && <p className="mt-1 pl-[60px] text-[12px] text-warn">Not sure you asked for this. Tick it to keep it.</p>}
                  {c.dupOf && (
                    <p className="mt-1 flex items-center gap-1.5 pl-[60px] text-[12px] text-warn">
                      <Copy className="h-3 w-3 shrink-0" /> Already on your list: “{c.dupOf.title}”
                    </p>
                  )}
                  {c.vague && !c.dupOf && <p className="mt-1 pl-[60px] text-[12px] text-warn">Too vague to act on — rename it or drop it.</p>}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex gap-2">
            <button onClick={() => void add()} disabled={!!busy || !cards.some((c) => c.keep)} className="press flex h-11 flex-1 items-center justify-center gap-2 rounded-[12px] bg-text text-[14px] font-semibold text-bg disabled:opacity-50">
              {busy === "sorting" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Add {cards.filter((c) => c.keep).length}
            </button>
            <button onClick={() => setCards([])} className="press h-11 rounded-[12px] border border-line px-4 text-[14px] text-muted">
              Cancel
            </button>
          </div>
        </div>
      )}
      {fit && (
        <p role="status" className={cn("flex items-center gap-2 border-t border-line px-4 py-2.5 text-[12.5px]", fit.state === "failed" ? "text-warn" : fit.state === "done" ? "text-ok" : "text-muted")}>
          {fit.state === "busy" && <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          <span className="min-w-0 flex-1">{fit.text}</span>
          {fit.state === "ready" && (
            <button onClick={() => { if (reviewDay(heard)) setFit(null); }} className="press h-8 shrink-0 rounded-[9px] border border-line-hi px-2.5 text-xs">
              Review blocks
            </button>
          )}
          {fit.state === "failed" && (
            <button onClick={() => void fitToday(heard)} className="press h-8 shrink-0 rounded-[9px] border border-line-hi px-2.5 text-[12px] text-text">
              Fit again
            </button>
          )}
        </p>
      )}
      {results.length > 0 && (
        <div className="border-t border-line px-4 py-3">
          <p className="mb-2 line-clamp-2 text-[12px] text-faint">“{heard}”</p>
          <ul className="flex flex-col gap-1.5">
            {results.map((r, i) => {
              const Icon = ICON[r.kind];
              const failed = !!r.error && !r.undo;
              return (
                <li key={i} className={cn("flex items-center gap-2.5 text-[13.5px]", r.undone && "opacity-45")}>
                  {failed ? <span className="h-4 w-4 shrink-0 text-center text-bad">!</span> : <Check className="h-4 w-4 shrink-0 text-ok" />}
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <span className={cn("min-w-0 flex-1 truncate", r.undone && "line-through")}>{r.label}</span>
                  {(r.error || r.warn) && <span className="truncate text-[11.5px] text-warn">{r.error || r.warn}</span>}
                  {r.undo && !r.undone && (
                    <button onClick={() => void undo(i)} className="press flex h-7 shrink-0 items-center gap-1 rounded-[8px] border border-line px-2 text-[12px] text-muted hover:text-text">
                      <RotateCcw className="h-3 w-3" /> Undo
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
