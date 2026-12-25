"use client";
import { useEffect, useState, useRef, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check, MessageCircle, Pencil, Plus, ArrowUpRight, Target } from "lucide-react";
import type { GoalStep } from "@/lib/goal-bridge";
import type { Vision } from "@/lib/vision";
import { SplitReveal } from "./calm-motion";
import { Horizon } from "./horizon";

const inks = { peach: "#e5a373", mint: "#95c99d", sky: "#8bbad0", lilac: "#c9b3d6" };
const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
type Sample = { day: string; done: number; total: number };
function date(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}
export function DayStudio({
  initial,
  week,
  owner,
  now,
  tz,
  goals = [],
  goalSteps = [],
}: {
  initial: Vision[];
  week: Sample[];
  owner: boolean;
  now: string;
  tz: string;
  goals?: { id: string; title: string }[];
  goalSteps?: GoalStep[];
}) {
  const today = week[6].day;
  const router = useRouter();
  const [edit, setEdit] = useState<Vision | null>();
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (edit === undefined) return;
    const form = editor.current;
    if (!form) return;
    const bounds = form.getBoundingClientRect();
    if (bounds.bottom > window.innerHeight - 90 || bounds.top < 70) {
      form.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
  }, [edit]);
  const [items, setItems] = useState(initial);
  const [clock, setClock] = useState(now);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pick, setPick] = useState(6);
  useEffect(() => setItems(initial), [initial]);
  useEffect(() => {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const tick = () => {
      if (document.hidden) return;
      if (new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(new Date()) !== today) {
        router.refresh();
        return;
      }
      setClock(fmt.format(new Date()));
    };
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [today, tz, router]);
  const report = week.map((s) => ({
    ...s,
    eligible: items.filter((i) => !i.createdDay || i.createdDay <= s.day).length,
    checks: items.filter((i) => i.completed.includes(s.day)).length,
  }));
  const current = report[6],
    selected = report[pick];
  const due = (i: Vision) => i.reminder && i.reminder <= clock && !i.completed.includes(today);
  const lead = items.find(due) ?? items.find((i) => !i.completed.includes(today)) ?? items[0];
  const progress = (current.done + current.checks) / Math.max(1, current.total + items.length);
  const stepByGoal = new Map(goalSteps.map((s) => [s.goalId, s]));
  const goalTitleById = new Map(goals.map((g) => [g.id, g.title]));

  function sendStepToPlanner(stepText: string) {
    window.dispatchEvent(new CustomEvent("today-plan-transcript", { detail: stepText, cancelable: true }));
  }

  async function submit(data: object) {
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/api/vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const result = await r.json();
      if (!r.ok) {
        setError(result.error || "Couldn’t save. Try again.");
        return;
      }
      setItems(result.items);
      setEdit(undefined);
      router.refresh();
    } catch {
      setError("Couldn’t reach the dashboard. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="vision" className="studio scroll-mt-20" style={{ "--sun": inks[lead?.color ?? "peach"] } as CSSProperties}>
      <header className="dawn-cover">
        <Horizon value={progress} />
        <div className="dawn-copy">
          <p className="text-sm text-muted">{date(today, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>
            <SplitReveal text="Today" />
          </h1>
          <p aria-live="polite">
            {current.total
              ? current.done + current.checks + " of " + (current.total + items.length) + " finished"
              : items.length
                ? current.checks + " of " + items.length + (items.length === 1 ? " check-in" : " check-ins") + " complete"
                : "Start with one small thing."}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <a href="#plan" className="dawn-action">
              Plan day <ArrowUpRight size={16} />
            </a>
            <Link className="dawn-tool" href="/goals">
              Goals
            </Link>
            <Link className="dawn-tool" href="/buddy">
              Buddy
            </Link>
            {owner && (
              <Link className="dawn-tool" href="/mirror">
                Reflect
              </Link>
            )}
          </div>
        </div>
      </header>
      <div className="week-strip">
        <div>
          <h2>Last 7 days</h2>
          <p aria-live="polite" className="text-sm text-muted">
            {pick === 6 ? "Today" : date(selected.day, { day: "numeric", month: "short" })}
            {selected.total > 0 && ` · ${selected.done}/${selected.total} items`}
            {selected.eligible > 0 && ` · ${selected.checks}/${selected.eligible} check-ins`}
            {!selected.total && !selected.eligible && " · Nothing planned"}
          </p>
        </div>
        <div className="week-days">
          {report.map((s, i) => (
            <button
              key={s.day}
              aria-pressed={pick === i}
              aria-label={
                date(s.day, { weekday: "short", day: "numeric", month: "long" }) +
                ", " +
                s.done +
                " of " +
                s.total +
                " items, " +
                s.checks +
                " check-ins"
              }
              onClick={() => setPick(i)}
            >
              <span>
                <i style={{ transform: "scaleY(" + Math.min(1, (s.done + s.checks) / Math.max(1, s.total + s.eligible)) + ")" }} />
              </span>
              {date(s.day, { weekday: "short" })}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2>Vision board</h2>
        {edit === undefined && items.length < 12 && (
          <button
            className="dawn-tool"
            disabled={busy}
            onClick={() => {
              setEdit(null);
              setError("");
            }}
          >
            <Plus size={16} /> Add vision
          </button>
        )}
      </div>
      {edit !== undefined ? (
        <form
          ref={editor} className="vision-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit({ ...Object.fromEntries(new FormData(e.currentTarget)), action: "save", id: edit?.id });
          }}
        >
          <label>
            What are you working towards?
            <input autoFocus name="title" maxLength={100} required defaultValue={edit?.title} placeholder="Run my first 10K" />
          </label>
          <label>
            Why it matters (optional)
            <textarea name="why" rows={2} maxLength={240} defaultValue={edit?.why} />
          </label>
          {(goals.length > 0 || !!edit?.goalId) && (
            <label>
              Linked goal (optional)
              <select name="goalId" defaultValue={edit?.goalId ?? ""}>
                <option value="">None (standalone vision)</option>
                {edit?.goalId && !goals.some((g) => g.id === edit.goalId) && (
                  <option value={edit.goalId}>Linked goal (completed/archived)</option>
                )}
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <label>
              Daily reminder (optional) · {new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts().find(part => part.type === "timeZoneName")?.value}
              <input name="reminder" type="time" defaultValue={edit?.reminder} />
            </label>
            <label>
              Color
              <select name="color" defaultValue={edit?.color ?? "peach"}>
                {Object.keys(inks).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="dawn-action" disabled={busy}>
              Save vision
            </button>
            <button
              type="button"
              className="dawn-tool"
              disabled={busy}
              onClick={() => {
                setEdit(undefined);
                setError("");
              }}
            >
              Cancel
            </button>
            {edit && (
              <button
                type="button"
                className="dawn-tool ml-auto"
                disabled={busy}
                onClick={() => {
                  if (confirm("Delete this vision and its check-ins?")) void submit({ action: "delete", id: edit.id });
                }}
              >
                Delete
              </button>
            )}
          </div>
        </form>
      ) : items.length ? (
        <ul className="vision-list">
          {items.map((i) => {
            const done = i.completed.includes(today);
            const step = i.goalId ? stepByGoal.get(i.goalId) : undefined;
            const linkedGoalName = step?.title ?? (i.goalId ? goalTitleById.get(i.goalId) : undefined);
            const askPrompt = step?.nextAction
              ? `Help me move my vision "${i.title}" (goal: ${step.title}) forward today — next step is "${step.nextAction.title}". What's the best way to execute it?`
              : `What's one concrete step I should put on today's plan to move "${i.title}" forward?`;
            return (
              <li key={i.id} style={{ "--ink": inks[i.color] } as CSSProperties}>
                <button
                  className="vision-check"
                  disabled={busy}
                  aria-label={"Check in for " + i.title}
                  aria-pressed={done}
                  onClick={() => submit({ action: "check", id: i.id, day: today, done: !done })}
                >
                  <Check size={21} />
                </button>
                <div className="min-w-0 flex-1">
                  <h3>{i.title}</h3>
                  {i.why && <p className="mt-1 text-sm text-muted">{i.why}</p>}
                  {linkedGoalName && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <Link href={`/goals/${i.goalId}`} className="inline-flex items-center gap-1 text-text underline-offset-4 hover:underline">
                        <Target size={12} className="text-hud shrink-0" aria-hidden />
                        <span>{linkedGoalName}</span>
                      </Link>
                      {step && (
                        <span className="tnum font-mono text-[11px] text-muted">
                          {fmtMin(step.weekMin)}/{fmtMin(step.targetMin)} this week
                          {step.pace === "behind" ? " · behind" : step.pace === "hit" ? " · hit" : " · on pace"}
                        </span>
                      )}
                    </div>
                  )}
                  {step?.nextAction && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className="min-w-0 truncate">Next: {step.nextAction.title} ({step.nextAction.minutes}m)</span>
                      {!step.onTodayPlan && (
                        <button
                          type="button"
                          onClick={() => sendStepToPlanner(step.stepLine)}
                          className="rounded-full border border-line-hi px-2 py-0.5 text-[11px] text-text hover:border-hud/50 hover:text-hud"
                        >
                          + Plan step
                        </button>
                      )}
                    </div>
                  )}
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                    {done ? "Checked in today" : due(i) ? "Ready for your check-in" : "Daily check-in"}
                    {i.reminder && (
                      <>
                        <Bell size={13} />
                        {i.reminder}
                      </>
                    )}
                    <Link
                      href={`/buddy?ask=${encodeURIComponent(askPrompt)}`}
                      className="inline-flex items-center gap-1 text-muted hover:text-text"
                    >
                      <MessageCircle size={12} aria-hidden /> Ask Buddy
                    </Link>
                  </p>
                </div>
                <button
                  className="dawn-tool"
                  disabled={busy}
                  aria-label={"Edit " + i.title}
                  onClick={() => {
                    setEdit(i);
                    setError("");
                  }}
                >
                  <Pencil size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted">Pin a vision, link it to a goal and check in once a day. Reminders are optional.</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-warn">
          {error}
        </p>
      )}
    </section>
  );
}
