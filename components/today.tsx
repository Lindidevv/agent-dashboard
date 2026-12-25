"use client";

import { CalendarPlus, Check, CircleCheck, Flag, ListTodo, LoaderCircle, MessageCircle, Mic, Plus, RotateCcw, Sparkles, Square, Target, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { EventDraft, PlanBlock } from "@/lib/calendar";
import type { Capture } from "@/lib/capture";
import type { CarryOverTask } from "@/lib/daily-ritual";
import type { GoalStep } from "@/lib/goal-bridge";
import type { Task, TaskDraft } from "@/lib/ticktick";
import { cn } from "@/lib/utils";
import { Panel } from "./kit";
import { ReplyBar } from "./reply-bar";
import { useDictation } from "./transcribe-audio";
import type { DayItem, DayPlacement, DayReview } from "@/lib/day-intake";

type ReviewRow = DayReview & { include: boolean };
type TaskReviewRow = { index: number; include: boolean; title: string; priority: 1 | 2 | 3; goalId: string | null };
type SyncState = "synced" | "pending" | "not-connected" | "not-needed";
type Intake = {
  review: ReviewRow[];
  draftId: string;
  day: string;
  items: DayItem[];
  blocks: DayPlacement[];
  tentative: DayPlacement[];
  clarifications: string[];
  calendarIssue?: string;
  left: Record<number, string>;
  related: (string | null)[];
  goalIds?: (string | null)[];
  goals?: { id: string; title: string }[];
  unresolved: string[];
  calendarVerified: boolean;
  calendarConnected: boolean;
  ticktickConnected: boolean;
};
type IntakeReceipt = {
  tasks: number;
  newTasks: number;
  blocks: number;
  linkedGoals?: number;
  calendar: SyncState;
  ticktick: SyncState;
  calendarError?: string;
  ticktickError?: string;
};
const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);


// Client pieces of the Today page: plan-my-day, the TickTick list, capture, and the TickTick connect form.

async function post<T>(url: string, body: unknown, method = "POST"): Promise<T> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(out?.error ?? `error ${res.status}`);
  return out as T;
}

const field = "rounded-[12px] border border-line bg-black/30 px-3 py-2 text-[15px] outline-none focus:border-line-hi";

export const KIND_STYLE: Record<PlanBlock["kind"], { label: string; bar: string; text: string }> = {
  task: { label: "Task", bar: "bg-codex", text: "text-codex" },
  focus: { label: "Focus", bar: "bg-hermes", text: "text-hermes" },
  break: { label: "Break", bar: "bg-opencode", text: "text-opencode" },
  routine: { label: "Routine", bar: "bg-faint", text: "text-muted" },
};

type Plan = { blocks: PlanBlock[]; summary: string; day: string; tz: string; baseRevision: string };

function initTaskReviews(next: Intake): TaskReviewRow[] {
  return next.items.flatMap((item, index) => {
    if (item.kind !== "task") return [];
    const hasIncludedBlock = next.review.some((r) => r.index === index && r.include);
    return [{
      index,
      include: !item.uncertain || hasIncludedBlock,
      title: item.title,
      priority: item.priority ?? 2,
      goalId: next.goalIds?.[index] ?? null,
    }];
  });
}

function SyncBadge({ label, state }: { label: string; state: SyncState }) {
  if (state === "not-needed") return null;
  const tone = state === "synced"
    ? "border-ok/35 bg-ok/10 text-ok"
    : state === "pending"
      ? "border-warn/35 bg-warn/10 text-warn"
      : "border-line bg-white/[0.03] text-muted";
  const word = state === "synced" ? "Synced" : state === "pending" ? "Pending retry" : "Not connected";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", tone)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", state === "synced" ? "bg-ok" : state === "pending" ? "bg-warn" : "bg-faint")} aria-hidden />
      {label}: {word}
    </span>
  );
}

export function PlanDay({
  canWrite,
  ticktickConnected: initialTickTick = false,
  owner = true,
  planned,
  initialNote,
  goalSteps = [],
  carryOver = [],
}: {
  canWrite: boolean;
  ticktickConnected?: boolean;
  owner?: boolean;
  planned: number;
  initialNote?: string;
  goalSteps?: GoalStep[];
  carryOver?: CarryOverTask[];
}) {
  const router = useRouter();
  const [note, setNote] = useState(initialNote ?? "");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<"" | "plan" | "apply">("");
  const [msg, setMsg] = useState("");
  const [intake, setIntake] = useState<Intake | null>(null);
  const [review, setReview] = useState<ReviewRow[]>([]);
  const [taskReviews, setTaskReviews] = useState<TaskReviewRow[]>([]);
  const [receipt, setReceipt] = useState<IntakeReceipt | null>(null);
  const [received, setReceived] = useState(false);
  const card = useRef<HTMLElement>(null);
  const inFlight = useRef(false);
  const voice = useDictation((spoken) => {
    setNote((prev) => [prev.trim(), spoken].filter(Boolean).join("\n"));
    setReceived(true);
  }, { disabled: !!busy || !!intake || !!plan, readyText: "Transcript ready. Edit if needed, then build your plan." });

  useEffect(() => {
    function receive(e: Event) {
      const spoken = (e as CustomEvent<string>).detail;
      if (!spoken?.trim() || inFlight.current || voice.isBusy()) return;
      e.preventDefault();
      const trimmed = spoken.trim();
      setNote((prev) => prev.toLowerCase().includes(trimmed.toLowerCase()) ? prev : [prev.trim(), trimmed].filter(Boolean).join("\n"));
      setPlan(null);
      setIntake(null);
      setReceipt(null);
      setReceived(true);
      setMsg("");
      const fold = card.current?.closest("details");
      if (fold) fold.open = true;
      card.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    window.addEventListener("today-plan-transcript", receive);
    return () => window.removeEventListener("today-plan-transcript", receive);
  }, [voice]);

  async function make() {
    if (inFlight.current || voice.isBusy()) return;
    inFlight.current = true;
    setBusy("plan");
    setMsg("");
    try {
      setReceipt(null);
      if (note.trim()) {
        const next = await post<Intake>("/api/plan/intake", { note });
        setIntake(next);
        setReview(next.review);
        setTaskReviews(initTaskReviews(next));
        setPlan(null);
      } else {
        setPlan(await post<Plan>("/api/plan", { note }));
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function recheckCalendar() {
    if (!intake || inFlight.current) return;
    inFlight.current = true;
    setBusy("plan");
    setMsg("");
    try {
      const next = await post<Intake>("/api/plan/intake", { draftId: intake.draftId, retryCalendar: true });
      const editedTitleByIndex = new Map<number, string>();
      for (const t of taskReviews) {
        if (t.title !== intake.items[t.index]?.title) editedTitleByIndex.set(t.index, t.title);
      }
      for (const r of review) {
        const orig = intake.review.find((o) => o.id === r.id);
        if (orig && r.title !== orig.title && !editedTitleByIndex.has(r.index)) editedTitleByIndex.set(r.index, r.title);
      }
      const nextReview = next.review.map((row) => {
        const old = intake.review.find((r) => r.index === row.index && r.start === row.start && r.end === row.end);
        const edited = old && review.find((r) => r.id === old.id);
        const customTitle = editedTitleByIndex.get(row.index);
        if (edited && (edited.title !== old.title || edited.start !== old.start || edited.end !== old.end || edited.include !== old.include)) {
          return { ...edited, id: row.id, title: customTitle ?? edited.title };
        }
        return customTitle ? { ...row, title: customTitle } : row;
      });
      const freshTasks = initTaskReviews({ ...next, review: nextReview });
      const prevTaskDefaults = new Map(initTaskReviews(intake).map((t) => [t.index, t]));
      const nextTasks = freshTasks.map((fresh) => {
        const prev = taskReviews.find((t) => t.index === fresh.index);
        const origDefault = prevTaskDefaults.get(fresh.index);
        if (!prev) return fresh;
        const userToggledInclude = origDefault && prev.include !== origDefault.include;
        const hasIncludedBlock = nextReview.some((r) => r.index === fresh.index && r.include);
        return {
          ...fresh,
          title: editedTitleByIndex.get(fresh.index) ?? fresh.title,
          priority: prev.priority,
          goalId: prev.goalId && next.goals?.some((g) => g.id === prev.goalId) ? prev.goalId : null,
          include: userToggledInclude ? prev.include || hasIncludedBlock : fresh.include || hasIncludedBlock,
        };
      });
      setIntake(next);
      setReview(nextReview);
      setTaskReviews(nextTasks);
      setReceipt(null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function applyIntake() {
    if (!intake || inFlight.current) return;
    inFlight.current = true;
    setBusy("apply");
    setMsg("");
    try {
      const r = await post<IntakeReceipt>("/api/plan/intake", {
        draftId: intake.draftId,
        reviews: review.filter((row) => row.include),
        tasks: taskReviews,
      });
      setReceipt(r);
      const local = `${r.tasks} task${r.tasks === 1 ? "" : "s"} on Today (${r.newTasks} new), ${r.blocks} time block${r.blocks === 1 ? "" : "s"} saved.`;
      const notFullyPlaced = Object.values(intake.left).filter((reason) => !reason.startsWith("Already")).length;
      const placementNotice = notFullyPlaced ? ` ${notFullyPlaced} item${notFullyPlaced === 1 ? "" : "s"} couldn't be fully placed.` : "";
      setMsg(local + placementNotice);
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  const updateReview = (id: string, patch: Partial<Pick<ReviewRow, "title" | "start" | "end" | "include">>) => {
    const target = review.find((r) => r.id === id);
    setReview((rows) => rows.map((r) => r.id === id ? { ...r, ...patch } : r));
    if (patch.include === true && target) {
      setTaskReviews((rows) => rows.map((t) => t.index === target.index ? { ...t, include: true } : t));
    }
  };

  // Keep task title and its linked Google Calendar time block titles aligned when edited once.
  const updateItemTitle = (index: number, nextTitle: string) => {
    setTaskReviews((rows) => rows.map((t) => t.index === index ? { ...t, title: nextTitle } : t));
    setReview((rows) => rows.map((r) => r.index === index ? { ...r, title: nextTitle } : r));
  };
  const updateTaskRow = (index: number, patch: Partial<Pick<TaskReviewRow, "include" | "priority" | "goalId">>) => {
    setTaskReviews((rows) => rows.map((t) => t.index === index ? { ...t, ...patch } : t));
    if (patch.include === false) {
      setReview((rows) => rows.map((r) => r.index === index ? { ...r, include: false } : r));
    }
  };
  const noteLines = new Set(
    note
      .split(/\r?\n/)
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
  );
  const appendGoalStep = (line: string) => {
    const norm = line.trim().toLowerCase();
    if (!norm || noteLines.has(norm)) return;
    setNote((prev) => [prev.trim(), line.trim()].filter(Boolean).join("\n"));
    setReceived(true);
  };

  const selectedBlocks = review.filter((r) => r.include);
  const selectedTasks = taskReviews.filter((t) => t.include);
  const incompleteBlocks = selectedBlocks.some((r) => !r.title.trim() || !r.start || !r.end ||
    (r.end === "00:00" ? r.start === "00:00" : r.start >= r.end));
  const incompleteTasks = selectedTasks.some((t) => !t.title.trim());
  const incomplete = incompleteBlocks || incompleteTasks;

  const editPlanBlock = (index: number, patch: Partial<Pick<PlanBlock, "start" | "end" | "title">>) =>
    setPlan((current) => current && { ...current, blocks: current.blocks.map((b, i) => i === index ? { ...b, ...patch, pinned: true } : b) });

  // Arriving from the assistant's "Re-plan" (?replan=…): start planning straight away.
  const auto = useRef(initialNote !== undefined);
  useEffect(() => {
    if (!auto.current) return;
    auto.current = false;
    void make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function apply() {
    if (!plan) return;
    setBusy("apply");
    setMsg("");
    try {
      const res = await fetch("/api/plan/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...plan, note }) });
      const r = (await res.json().catch(() => null)) as { ok?: boolean; vault?: boolean; calendar?: boolean; error?: string; stored?: boolean } | null;
      if (!res.ok || !r?.ok) {
        setMsg(`${r?.error ?? `error ${res.status}`}${r?.stored ? " The plan itself is saved on Today." : ""}`);
        if (r?.stored) {
          setPlan(null);
          setNote("");
          router.refresh();
        }
        return;
      }
      setPlan(null);
      setNote("");
      setMsg(
        r.calendar
          ? r.vault
            ? "On your calendar and saved to Obsidian (100 - Me/plans)."
            : "On your calendar. The Obsidian note was skipped — the vault isn't writable yet."
          : r.vault
            ? "Saved to Today and Obsidian. Connect Google Calendar to put it on the calendar too."
            : "Saved to Today. Connect Google Calendar and the vault to mirror it.",
      );
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  const ttReady = owner && (intake ? intake.ticktickConnected : initialTickTick);
  const gcalReady = intake ? intake.calendarConnected : canWrite;
  const saveLabel = (() => {
    if (busy === "apply") return "Saving & syncing…";
    const dests: string[] = [];
    if (selectedBlocks.length && gcalReady) dests.push("Google Calendar");
    if (selectedTasks.length && ttReady) dests.push("TickTick");
    if (dests.length) return `Save to ${dests.join(" & ")}`;
    return selectedBlocks.length ? "Save to Today" : "Save tasks";
  })();
  const needsSyncRetry = !!receipt && (receipt.calendar === "pending" || (owner && receipt.ticktick === "pending"));

  return (
    <section id="plan" ref={card} className="scroll-mt-20">
      <Panel className="brackets relative p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-[1.35rem] leading-tight font-medium tracking-[-0.02em] flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-hud shrink-0" strokeWidth={1.75} aria-hidden />
              {planned ? "Daily planner" : "Plan your day"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {owner
                ? "Speak or write your day to create Google Calendar time blocks and TickTick tasks."
                : "Speak or write your day to create time blocks and tasks."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1", gcalReady ? "border-ok/30 bg-ok/10 text-ok" : "border-line text-muted")}>
              <span className={cn("h-1.5 w-1.5 rounded-full", gcalReady ? "bg-ok" : "bg-faint")} aria-hidden />
              Google Calendar
            </span>
            {owner && (ttReady ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/10 px-2.5 py-1 text-ok">
                <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden />
                TickTick
              </span>
            ) : (
              <a href="#ticktick-connect" className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-muted hover:border-line-hi hover:text-text">
                <span className="h-1.5 w-1.5 rounded-full bg-faint" aria-hidden />
                Connect TickTick
              </a>
            ))}
          </div>
        </div>

        {intake ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5 text-sm">
              <p className="text-text font-medium">{receipt ? "Plan saved" : "Review before saving"} · <span className="tnum font-mono text-xs text-muted">{intake.day}</span></p>
              <p className="tnum text-xs text-muted">
                {selectedTasks.length} task{selectedTasks.length === 1 ? "" : "s"} · {selectedBlocks.length} time block{selectedBlocks.length === 1 ? "" : "s"}
              </p>
            </div>
            {!receipt && <p className="text-xs text-muted">Edit any title once to update both TickTick and Google Calendar. Nothing is written until you save.</p>}
            {!intake.calendarVerified && <p className="rounded-[12px] border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">{intake.calendarIssue ?? "Calendar availability couldn’t be verified."} Proposed times below are not booked.</p>}
            {intake.clarifications?.map((message) => <p key={message} className="text-sm text-warn">{message}</p>)}

            <div className="space-y-2.5">
              {intake.items.map((item, i) => {
                const taskRow = taskReviews.find((t) => t.index === i);
                const itemBlocks = review.filter((r) => r.index === i);
                const sharedTitle = taskRow?.title ?? itemBlocks[0]?.title ?? item.title;
                const dimmed = item.kind === "task" && taskRow && !taskRow.include && !itemBlocks.some((b) => b.include);
                return (
                  <div key={i} className={cn("rounded-[14px] border border-line bg-white/[0.03] p-3.5 transition-opacity", dimmed && "opacity-55")}>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.kind === "task" && taskRow && (
                        <input
                          type="checkbox"
                          disabled={!!busy || !!receipt}
                          checked={taskRow.include}
                          onChange={(e) => updateTaskRow(i, { include: e.target.checked })}
                          aria-label={`Include task ${sharedTitle}`}
                          className="h-4 w-4 accent-[var(--color-hud)]"
                        />
                      )}
                      {taskRow || itemBlocks.length > 0 ? (
                        <input
                          type="text"
                          maxLength={110}
                          disabled={!!busy || !!receipt}
                          value={sharedTitle}
                          onChange={(e) => updateItemTitle(i, e.target.value)}
                          aria-label={`Title for ${item.title}`}
                          className="bare-field min-w-0 flex-1 bg-transparent text-[15px] font-medium text-text focus:outline-none"
                        />
                      ) : (
                        <p className="min-w-0 flex-1 text-[15px] font-medium text-text">{sharedTitle}</p>
                      )}
                      {item.kind === "task" && taskRow && !intake.related[i] && (
                        <select
                          disabled={!!busy || !!receipt || !taskRow.include}
                          value={taskRow.priority}
                          onChange={(e) => updateTaskRow(i, { priority: Number(e.target.value) as 1 | 2 | 3 })}
                          aria-label={`Priority for ${sharedTitle}`}
                          className="rounded-[9px] border border-line bg-black/30 px-2 py-1 text-xs text-muted"
                        >
                          <option value={1}>Low</option>
                          <option value={2}>Medium</option>
                          <option value={3}>High</option>
                        </select>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{item.kind === "task" ? (intake.related[i] ? "Existing TickTick task" : "TickTick task") : "Calendar block"}</span>
                        <span>·</span>
                        <span className="tnum">{item.minutes} min{item.guessed ? " est." : ""}</span>
                        {item.deadline && <><span>·</span><span className="tnum text-warn">due {item.deadline}</span></>}
                      </p>
                      {item.kind === "task" && taskRow && (intake.goals?.length ?? 0) > 0 && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
                          <Target className={cn("h-3 w-3 shrink-0", taskRow.goalId ? "text-ok" : "text-faint")} aria-hidden />
                          <select
                            disabled={!!busy || !!receipt || !taskRow.include}
                            value={taskRow.goalId ?? ""}
                            onChange={(e) => updateTaskRow(i, { goalId: e.target.value || null })}
                            aria-label={`Goal for ${sharedTitle}`}
                            className="max-w-[180px] truncate rounded-[9px] border border-line bg-black/30 px-2 py-1 text-xs text-text disabled:opacity-50"
                          >
                            <option value="">No goal linked</option>
                            {intake.goals!.map((g) => (
                              <option key={g.id} value={g.id}>{g.title}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                    {item.notes && <p className="mt-1 text-xs text-muted">{item.notes}</p>}

                    {itemBlocks.map((r, n) => (
                      <fieldset key={r.id} disabled={!!busy || !!receipt} className="mt-2.5 rounded-[11px] border border-line bg-black/20 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex min-h-8 items-center gap-2 text-xs font-medium text-text">
                            <input type="checkbox" checked={r.include} onChange={(e) => updateReview(r.id, { include: e.target.checked })} className="accent-[var(--color-hud)]" />
                            Google Calendar block{itemBlocks.length > 1 ? ` ${n + 1}` : ""}
                            <span className="font-normal text-muted">
                              ({item.exactEnd ? "exact" : item.uncertain ? "needs time" : item.start && !item.windowEnd ? "pinned" : "suggested"})
                            </span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input type="time" step={60} aria-label={`Start for ${sharedTitle}`} value={r.start} onChange={(e) => updateReview(r.id, { start: e.target.value })} className="tnum rounded-[9px] border border-line bg-black/30 px-2 py-1 text-xs text-text [color-scheme:dark]" />
                            <span className="text-faint">–</span>
                            <input type="time" step={60} aria-label={`End for ${sharedTitle}`} value={r.end} onChange={(e) => updateReview(r.id, { end: e.target.value })} className="tnum rounded-[9px] border border-line bg-black/30 px-2 py-1 text-xs text-text [color-scheme:dark]" />
                          </div>
                        </div>
                        {r.end === "00:00" && <p className="mt-1 text-xs text-muted">Ends at midnight, at the start of the next day.</p>}
                      </fieldset>
                    ))}
                    {intake.left[i] && <p className="mt-1.5 text-xs text-warn">{intake.left[i]}</p>}
                    {item.quote && (
                      <details className="mt-1.5 text-xs text-faint">
                        <summary className="cursor-pointer hover:text-muted">Transcript excerpt</summary>
                        <p className="mt-1 whitespace-pre-wrap break-words text-muted">{item.quote.replace(/^~ /, "")}</p>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>

            {!!intake.unresolved.length && (
              <details className="rounded-[12px] border border-line px-3 py-2 text-xs text-muted" open={!intake.items.length}>
                <summary className="cursor-pointer">Not added from transcript ({intake.unresolved.length})</summary>
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5">{intake.unresolved.map((q, i) => <li key={i}>{q}</li>)}</ul>
              </details>
            )}
            {!receipt && incomplete && <p role="status" className="text-xs text-warn">Give every included item a title and set an end time after the start time.</p>}

            {receipt && (
              <div className="space-y-2 rounded-[12px] border border-line bg-white/[0.03] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <SyncBadge label="Google Calendar" state={receipt.calendar} />
                  <SyncBadge label="TickTick" state={receipt.ticktick} />
                  {!!receipt.linkedGoals && (
                    <Link href="/goals" className="inline-flex items-center gap-1.5 rounded-full border border-ok/35 bg-ok/10 px-2.5 py-1 text-xs text-ok hover:bg-ok/15">
                      <Target className="h-3 w-3" aria-hidden />
                      {receipt.linkedGoals} linked to goal{receipt.linkedGoals === 1 ? "" : "s"}
                    </Link>
                  )}
                  <Link href="/buddy?ask=Review+today%27s+plan+against+my+goals+and+tell+me+what+matters+most." className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-text">
                    <MessageCircle className="h-3.5 w-3.5 text-hud" aria-hidden /> Check in with Buddy
                  </Link>
                </div>
                {receipt.calendarError && <p className="text-xs text-warn">Calendar: {receipt.calendarError}</p>}
                {receipt.ticktickError && <p className="text-xs text-warn">TickTick: {receipt.ticktickError}</p>}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {!intake.calendarVerified && (
                <button onClick={recheckCalendar} disabled={!!busy} className="press h-11 rounded-[12px] border border-line-hi px-4 text-sm">
                  {busy === "plan" ? "Checking…" : "Retry calendar check"}
                </button>
              )}
              {!receipt && (
                <button
                  onClick={applyIntake}
                  disabled={!!busy || incomplete || (!intake.calendarVerified && !!selectedBlocks.length) || (!selectedBlocks.length && !selectedTasks.length)}
                  className="press flex h-11 items-center gap-2 rounded-[12px] bg-text px-5 text-sm font-medium text-bg disabled:opacity-40"
                >
                  {busy === "apply" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {saveLabel}
                </button>
              )}
              {needsSyncRetry && (
                <button onClick={applyIntake} disabled={!!busy} className="press flex h-11 items-center gap-2 rounded-[12px] bg-text px-4 text-sm font-medium text-bg disabled:opacity-40">
                  <RotateCcw className="h-4 w-4" />
                  {busy ? "Retrying…" : "Retry pending sync"}
                </button>
              )}
              <button
                disabled={!!busy}
                onClick={() => {
                  setIntake(null);
                  setReceipt(null);
                  if (receipt && intake.calendarVerified && !needsSyncRetry && !intake.unresolved.length) {
                    setNote("");
                    setReceived(false);
                  }
                }}
                className="press h-11 rounded-[12px] border border-line-hi px-4 text-sm text-muted hover:text-text"
              >
                {receipt ? "New plan" : "Edit transcript"}
              </button>
            </div>
          </div>
        ) : !plan ? (
          <div className="mt-4 space-y-3">
            {goalSteps.length > 0 && (
              <div className="rounded-[14px] border border-line bg-white/[0.025] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-text">
                    <Target className="h-3.5 w-3.5 text-hud" aria-hidden />
                    What moves your goals today
                  </p>
                  <div className="flex items-center gap-3 text-xs">
                    <Link href="/buddy?ask=Looking+at+my+goals+and+vision+board%2C+what+are+the+exact+1-2+moves+I+should+put+on+today%27s+plan%3F" className="inline-flex items-center gap-1 text-muted hover:text-text">
                      <MessageCircle className="h-3 w-3 text-hud" aria-hidden /> Ask Buddy
                    </Link>
                    <Link href="/goals" className="text-muted hover:text-text">
                      All goals
                    </Link>
                  </div>
                </div>
                <ul className="mt-2.5 space-y-2">
                  {goalSteps.slice(0, 3).map((g) => {
                    const stepLine = g.stepLine;
                    const added = note.toLowerCase().includes(stepLine.toLowerCase());
                    return (
                      <li key={g.goalId} className="flex flex-wrap items-start justify-between gap-2 rounded-[11px] border border-line/70 bg-black/20 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Link href={`/goals/${g.goalId}`} className="font-medium text-text underline-offset-4 hover:underline">
                              {g.title}
                            </Link>
                            <span className={cn("tnum font-mono text-[11px]", g.pace === "behind" ? "text-warn" : g.pace === "hit" ? "text-ok" : "text-muted")}>
                              {fmtMin(g.weekMin)}/{fmtMin(g.targetMin)}
                              {g.pace === "behind" ? ` · ${fmtMin(g.gapMin)} behind` : g.pace === "hit" ? " · hit" : ""}
                            </span>
                            {g.onTodayPlan && (
                              <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-[10.5px] text-ok">On plan</span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-muted">
                            {g.nextAction ? (
                              <>
                                <span className="text-faint">{g.nextAction.source === "mentor" ? "Mentor order: " : g.nextAction.source === "task" ? "Open task: " : "Next step: "}</span>
                                <span className="text-text">{g.nextAction.title}</span>
                                <span className="tnum text-faint"> · {g.nextAction.minutes}m</span>
                              </>
                            ) : (
                              <span>No next step yet — <Link href={`/goals/${g.goalId}`} className="underline">set one on Goals</Link></span>
                            )}
                          </p>
                          {g.nextAction?.how && (
                            <details className="mt-1 text-xs text-faint">
                              <summary className="cursor-pointer hover:text-muted">How to execute</summary>
                              <p className="mt-1 whitespace-pre-wrap text-muted">{g.nextAction.how}</p>
                            </details>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!!busy || voice.busy || added}
                          onClick={() => appendGoalStep(stepLine)}
                          className={cn(
                            "press inline-flex h-8 shrink-0 items-center gap-1 rounded-[9px] border px-2.5 text-xs transition-colors",
                            added
                              ? "border-ok/35 bg-ok/10 text-ok"
                              : "border-line-hi text-text hover:border-hud/50 hover:text-hud",
                          )}
                        >
                          {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                          {added ? "In plan" : "Add to plan"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {carryOver.length > 0 && (() => {
              const allAdded = carryOver.every((t) => noteLines.has(t.stepLine.trim().toLowerCase()));
              return (
                <div className="border-t border-line pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="font-medium text-text">
                      Unfinished from earlier ({carryOver.length})
                    </p>
                    <button
                      type="button"
                      disabled={!!busy || voice.busy || allAdded}
                      onClick={() => {
                        const seen = new Set(noteLines);
                        const additions: string[] = [];
                        for (const t of carryOver) {
                          const norm = t.stepLine.trim().toLowerCase();
                          if (!seen.has(norm)) {
                            seen.add(norm);
                            additions.push(t.stepLine.trim());
                          }
                        }
                        if (!additions.length) return;
                        setNote((prev) => [prev.trim(), ...additions].filter(Boolean).join("\n"));
                        setReceived(true);
                      }}
                      className="press rounded-full border border-warn/40 px-2.5 py-0.5 text-[11px] font-medium text-warn hover:bg-warn/10 disabled:opacity-45"
                    >
                      {allAdded ? "All in plan" : "+ Carry all into today"}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {carryOver.map((t) => {
                      const added = noteLines.has(t.stepLine.trim().toLowerCase());
                      return (
                        <button
                          key={t.id}
                          type="button"
                          disabled={!!busy || voice.busy || added}
                          onClick={() => appendGoalStep(t.stepLine)}
                          className={cn(
                            "press inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                            added
                              ? "border-ok/35 bg-ok/10 text-ok"
                              : "border-line bg-bg/50 text-text hover:border-warn/50",
                          )}
                        >
                          {added ? <Check className="h-3 w-3 shrink-0" /> : <Plus className="h-3 w-3 shrink-0 text-warn" />}
                          <span className="max-w-[210px] truncate">{t.title}</span>
                          <span className="tnum font-mono text-[10.5px] text-faint">{t.estimateMin}m</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={voice.toggle}
                disabled={!!busy || voice.mic.starting || voice.transcribing}
                className={cn(
                  "press flex h-11 items-center gap-2 rounded-[12px] px-4 text-sm font-medium transition-colors disabled:opacity-50",
                  voice.mic.recording ? "bg-bad text-white" : "bg-hud/18 text-hud border border-hud/30 hover:bg-hud/25",
                )}
              >
                {voice.mic.starting || voice.transcribing ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : voice.mic.recording ? (
                  <Square className="h-3.5 w-3.5" fill="currentColor" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
                {voice.mic.recording
                  ? `Stop recording · ${voice.mic.seconds}s`
                  : voice.transcribing
                    ? "Transcribing…"
                    : "Dictate your day"}
              </button>
              {voice.hasRetry && (
                <button type="button" disabled={voice.busy || !!busy} onClick={voice.retry} className="press flex h-11 items-center gap-2 rounded-[12px] border border-line-hi px-3.5 text-sm text-muted hover:text-text">
                  <RotateCcw className="h-4 w-4" /> Retry transcription
                </button>
              )}
            </div>

            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              disabled={!!busy || voice.busy}
              aria-label="Your day plan transcript"
              placeholder="Talk through your day or type it: “From 09:30 to 11:00 study databases, finish the API fix for 90 mins, gym at 18:00, don't forget to email my mentor by 16:00.”"
              className={`${field} w-full resize-none [field-sizing:content]`}
            />

            {(voice.status || received) && <p className="text-xs text-muted" role="status">{voice.status || "Transcript ready. Edit any word before building your plan."}</p>}
            {voice.error && <p className="text-sm text-bad" role="alert">{voice.error}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={make}
                disabled={!!busy || voice.busy}
                className="press flex h-11 items-center gap-2 rounded-[12px] bg-text px-5 text-sm font-medium text-bg disabled:opacity-40"
              >
                {busy === "plan" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {busy === "plan" ? "Building plan…" : note.trim() ? "Build plan from transcript" : planned ? "Auto-plan remaining tasks" : "Auto-plan my day"}
              </button>
              {note.trim() && (
                <button
                  type="button"
                  disabled={!!busy || voice.busy}
                  onClick={() => { setNote(""); setReceived(false); setMsg(""); }}
                  className="press h-11 rounded-[12px] px-3.5 text-sm text-muted hover:text-text"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="rise mt-4">
            {plan.summary && <p className="text-[15px] leading-relaxed">{plan.summary}</p>}
            {plan.blocks.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No blocks fit. Try adding a voice note about what matters today.</p>
            ) : (
              <ol className="mt-4 flex flex-col gap-1.5">
                {plan.blocks.map((b, i) => (
                  <li key={i} className="flex items-start gap-3 rounded-[12px] bg-white/[0.03] p-2.5">
                    <span className={cn("mt-1 h-8 w-[3px] shrink-0 rounded-full", KIND_STYLE[b.kind].bar)} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-xs", KIND_STYLE[b.kind].text)}>{KIND_STYLE[b.kind].label}{b.taskId && " · linked task"}</p>
                      <input
                        type="text"
                        maxLength={110}
                        aria-label={`Calendar title for ${b.title}`}
                        value={b.title}
                        disabled={!!busy}
                        className={`${field} mt-1 w-full`}
                        onChange={(e) => editPlanBlock(i, { title: e.target.value })}
                      />
                      <div className="mt-1.5 flex items-center gap-2">
                        <input type="time" step={60} aria-label="Start" value={b.start} disabled={!!busy} className={`${field} tnum min-w-0 flex-1 [color-scheme:dark]`} onChange={(e) => editPlanBlock(i, { start: e.target.value })} />
                        <span className="text-faint">–</span>
                        <input type="time" step={60} aria-label="End" value={b.end} disabled={!!busy} className={`${field} tnum min-w-0 flex-1 [color-scheme:dark]`} onChange={(e) => editPlanBlock(i, { end: e.target.value })} />
                      </div>
                    </div>
                    <button
                      onClick={() => setPlan({ ...plan, blocks: plan.blocks.filter((_, j) => j !== i) })}
                      aria-label={`Remove ${b.title}`}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-faint hover:bg-white/5 hover:text-text"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={apply}
                disabled={!!busy || !plan.blocks.length || plan.blocks.some((b) => !b.title.trim() || !b.start || !b.end || b.start >= b.end)}
                className="press flex h-11 items-center gap-2 rounded-[12px] bg-text px-5 text-sm font-medium text-bg disabled:opacity-40"
              >
                {busy === "apply" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />} {canWrite ? "Put on Google Calendar" : "Keep this plan"}
              </button>
              <button onClick={make} disabled={!!busy} className="press h-11 rounded-[12px] px-4 text-sm text-muted hover:bg-white/5 hover:text-text">
                {busy === "plan" ? "Planning…" : "Try again"}
              </button>
              <button onClick={() => setPlan(null)} disabled={!!busy} className="press h-11 rounded-[12px] px-4 text-sm text-muted hover:bg-white/5 hover:text-text">
                Discard
              </button>
            </div>
            {!canWrite && <p className="mt-2 text-xs text-faint">Google Calendar isn&apos;t connected — the plan is still saved on Today and in Obsidian.</p>}
          </div>
        )}
        {msg && (
          <p className="mt-3 text-sm text-muted" aria-live="polite">
            {msg}
          </p>
        )}
      </Panel>
    </section>
  );
}

const FLAG: Record<number, string> = { 5: "text-bad", 3: "text-warn", 1: "text-codex" };

export function TaskList({ groups }: { groups: { label: string; tone?: "bad"; tasks: Task[] }[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  async function complete(t: Task) {
    setDone((d) => new Set(d).add(t.id));
    setErr("");
    try {
      await post("/api/ticktick/tasks", { projectId: t.projectId, id: t.id }, "PATCH");
    } catch (e) {
      setDone((d) => {
        const n = new Set(d);
        n.delete(t.id);
        return n;
      });
      setErr(e instanceof Error ? e.message : String(e));
    }
  }
  const when = (t: Task) => (t.allDay || !t.due ? "" : new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(t.due)));
  const shown = groups.map((g) => ({ ...g, tasks: g.tasks.filter((t) => !done.has(t.id)) })).filter((g) => g.tasks.length);
  return (
    <Panel className="overflow-hidden">
      {err && <p className="border-b border-line px-4 py-2 text-xs text-bad">{err}</p>}
      {shown.length === 0 ? (
        <p className="flex items-center gap-2 px-5 py-6 text-sm text-muted">
          <CircleCheck className="h-4 w-4 text-ok" /> Nothing open for today. Nice.
        </p>
      ) : (
        shown.map((g) => (
          <div key={g.label}>
            <p className={cn("hud-label px-4 pt-3 pb-1", g.tone === "bad" && "!text-bad")}>
              {g.label} · {g.tasks.length}
            </p>
            {g.tasks.map((t) => (
              <div key={t.id} className="flex min-h-14 items-center gap-3 border-b border-line px-4 py-2.5 last:border-0">
                <button
                  onClick={() => complete(t)}
                  aria-label={`Complete ${t.title}`}
                  className="group grid h-9 w-9 shrink-0 place-items-center rounded-full"
                >
                  <span className="grid h-5 w-5 place-items-center rounded-full border border-line-hi transition-colors group-hover:border-ok group-hover:bg-ok/15">
                    <Check className="h-3 w-3 text-ok opacity-0 transition-opacity group-hover:opacity-100" />
                  </span>
                </button>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug">{t.title}</span>
                  <span className="text-xs text-faint">
                    {[t.project, when(t), g.tone === "bad" && t.due ? `due ${t.due.slice(0, 10)}` : ""].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {t.priority > 0 && <Flag className={cn("h-4 w-4 shrink-0", FLAG[t.priority])} aria-label="Priority" />}
              </div>
            ))}
          </div>
        ))
      )}
    </Panel>
  );
}

export function CaptureBar() {
  const router = useRouter();
  const [draft, setDraft] = useState<Capture | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (draft) card.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [draft]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      if (draft.kind === "event") await post("/api/calendar/events", { draft: draft.event });
      else {
        // Tasks go on the dashboard list (v5); a future date puts it on that day.
        const tk = draft.task;
        const pri = tk.priority >= 5 ? 3 : tk.priority >= 3 ? 2 : tk.priority >= 1 ? 1 : 0;
        const today = new Intl.DateTimeFormat("en-CA").format(new Date());
        await post("/api/todos", { title: tk.title, day: tk.date && tk.date > today ? tk.date : undefined, due: tk.date ? (tk.time ? `${tk.date}T${tk.time}` : tk.date) : undefined, priority: pri });
      }
      setSaved(draft.kind === "event" ? "Added to your calendar." : "Added to your tasks.");
      setDraft(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  // Switching kind keeps the title and date.
  function switchKind(kind: Capture["kind"]) {
    if (!draft || draft.kind === kind) return;
    const title = draft.kind === "event" ? draft.event.title : draft.task.title;
    const date = draft.kind === "event" ? draft.event.date : draft.task.date;
    setDraft(
      kind === "event"
        ? { kind, event: { title, date: date ?? new Date().toISOString().slice(0, 10), allDay: true } }
        : { kind, task: { title, date, priority: 0 } },
    );
  }

  const ev = draft?.kind === "event" ? draft.event : null;
  const tk = draft?.kind === "task" ? draft.task : null;
  const setEv = (p: Partial<EventDraft>) => ev && setDraft({ kind: "event", event: { ...ev, ...p } });
  const setTk = (p: Partial<TaskDraft>) => tk && setDraft({ kind: "task", task: { ...tk, ...p } });

  return (
    <>
      {draft && (
        <div ref={card} className="rise panel brackets mt-8 p-5">
          <div className="mb-3 flex gap-1 rounded-[12px] bg-white/[0.04] p-1 text-sm" role="tablist" aria-label="Save as">
            {(["task", "event"] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={draft.kind === k}
                onClick={() => switchKind(k)}
                className={cn("flex flex-1 items-center justify-center gap-2 rounded-[9px] px-3 py-2", draft.kind === k ? "bg-white/[0.09] text-text" : "text-muted")}
              >
                {k === "task" ? <ListTodo className="h-4 w-4" /> : <CalendarPlus className="h-4 w-4" />} {k === "task" ? "Task" : "Calendar event"}
              </button>
            ))}
          </div>
          {ev && (
            <>
              <input type="text" autoComplete="off" value={ev.title} onChange={(e) => setEv({ title: e.target.value })} aria-label="Title" className={`${field} w-full`} />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input type="date" value={ev.date} onChange={(e) => setEv({ date: e.target.value })} aria-label="Date" className={field} />
                {!ev.allDay && (
                  <>
                    <input type="time" value={ev.start ?? ""} onChange={(e) => setEv({ start: e.target.value })} aria-label="Starts" className={field} />
                    <span className="text-faint">–</span>
                    <input type="time" value={ev.end ?? ""} onChange={(e) => setEv({ end: e.target.value })} aria-label="Ends" className={field} />
                  </>
                )}
                <label className="flex items-center gap-2 px-1 text-sm text-muted">
                  <input
                    type="checkbox"
                    checked={ev.allDay}
                    onChange={(e) => setEv(e.target.checked ? { allDay: true, start: undefined, end: undefined } : { allDay: false, start: "09:00", end: "10:00" })}
                    className="accent-[var(--color-claude)]"
                  />
                  All day
                </label>
              </div>
            </>
          )}
          {tk && (
            <>
              <input type="text" autoComplete="off" value={tk.title} onChange={(e) => setTk({ title: e.target.value })} aria-label="Task" className={`${field} w-full`} />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input type="date" value={tk.date ?? ""} onChange={(e) => setTk({ date: e.target.value || undefined, time: e.target.value ? tk.time : undefined })} aria-label="Due date" className={field} />
                {tk.date && <input type="time" value={tk.time ?? ""} onChange={(e) => setTk({ time: e.target.value || undefined })} aria-label="Due time" className={field} />}
                <select value={tk.priority} onChange={(e) => setTk({ priority: Number(e.target.value) as TaskDraft["priority"] })} aria-label="Priority" className={field}>
                  <option value={0}>No priority</option>
                  <option value={1}>Low</option>
                  <option value={3}>Medium</option>
                  <option value={5}>High</option>
                </select>
              </div>
              <p className="mt-2 text-xs text-faint">{tk.date ? "Goes on your task list, due on this date." : "Goes on today's task list."}</p>
            </>
          )}
          {error && <p className="mt-3 text-sm text-bad" aria-live="polite">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button onClick={save} disabled={saving} className="flex items-center gap-2 h-10 rounded-[12px] bg-text px-5 text-sm font-medium text-bg disabled:opacity-40">
              {saving && <LoaderCircle className="h-4 w-4 animate-spin" />} Save
            </button>
            <button onClick={() => setDraft(null)} className="h-10 rounded-[12px] px-4 text-sm text-muted hover:bg-white/5 hover:text-text">
              Discard
            </button>
          </div>
        </div>
      )}
      {!draft && saved && (
        <p className="mt-6 flex items-center gap-2 text-sm text-ok" aria-live="polite">
          <CircleCheck className="h-4 w-4" /> {saved}
        </p>
      )}
      <div className="h-28" aria-hidden />
      <ReplyBar
        placeholder="Add a task or event — “dentist Fri 3pm”, “send invoice by Monday”"
        onSend={async (text) => {
          setError("");
          setSaved("");
          setDraft(await post<Capture>("/api/capture", { text }));
        }}
      />
    </>
  );
}

export { TickTickConnect } from "./ticktick-connect";
