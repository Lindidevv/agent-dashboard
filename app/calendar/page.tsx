import { ArrowUpRight, MapPin } from "lucide-react";
import { headers } from "next/headers";
import { AssistantPanel } from "@/components/assistant-panel";
import { DayBoard } from "@/components/day-board";
import { TaskSync } from "@/components/task-sync";
import { SayIt } from "@/components/say-it";
import { AutopilotStrip } from "@/components/autopilot-strip";
import { Panel, StatusPill } from "@/components/kit";
import { DayStudio } from "@/components/day-studio";
import { QuickBlock } from "@/components/quick-block";
import { dailyRitual } from "@/lib/daily-ritual";
import { openGoalsList, todayGoalSteps } from "@/lib/goal-bridge";
import { readGoals } from "@/lib/goals";
import { isOwner, userTz } from "@/lib/tenant";
import { readVisionSafe } from "@/lib/vision";
import { tally } from "@/lib/day-tally";
import { NowCard, type NowItem } from "@/components/now-card";
import { OwedGate } from "@/components/owed-gate";
import { PushTomorrow } from "@/components/push-tomorrow";
import { PlanDay, TickTickConnect } from "@/components/today";
import { DayTimeline } from "@/components/day-timeline";
import { OpenHash } from "@/components/open-hash";
import { TodoBoard } from "@/components/todo-board";
import { briefPending, readBrief, readChat, type BriefSlot } from "@/lib/assistant";
import { autopilotEnabled, readAutopilot } from "@/lib/autopilot";
import { board } from "@/lib/day-board";
import { addDays, calendarConnected, dayString, type CalEvent } from "@/lib/calendar";
import { owed } from "@/lib/accountability";
import { activeBlocks, planStats, readPlan } from "@/lib/plan-store";
import { freeSlots, today } from "@/lib/planner";
import { agendaTasks, listTodos } from "@/lib/todos";
import { ticktickConnected } from "@/lib/ticktick";
import { cn } from "@/lib/utils";
import { page } from "@/lib/guard";

export const dynamic = "force-dynamic";

// Today (v5.3, trimmed): Say it, the day board (habits, tasks, goals), the plan, the calendar, the Day
// assistant and Autopilot, every task folded away at the bottom. The mirror and the morning push live on
// Home and /mirror.
// "HH:MM" on a calendar day in a time zone → the ISO instant.
function zoned(day: string, hhmm: string, tz: string): string {
  const guess = Date.parse(`${day}T${hhmm}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return new Date(guess - (shown - guess)).toISOString();
}


async function TodayPage({ searchParams }: { searchParams: Promise<{ task?: string; ticktick_error?: string; replan?: string; autopilot?: string }> }) {
  const { task, ticktick_error, replan, autopilot } = await searchParams;
  const t = await today();
  const host = (await headers()).get("x-forwarded-host");
  const callback = `${host ? `https://${host}` : "https://agents.383ks.com"}/api/ticktick/callback`;
  const google = calendarConnected();
  const ticktick = ticktickConnected();

  const time = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: t.tz, hour: "2-digit", minute: "2-digit", hourCycle:"h23" }).format(new Date(iso));
  const now = Date.now();
  // Plan blocks have their own section with Start / Done / Move; the Schedule shows fixed events only.
  const schedule = t.events.filter((e) => !e.planned);
  const timed = schedule.filter((e) => !e.allDay);
  const selectedTask = task ? listTodos().find(item=>item.id===task) : undefined;
  const tasks = agendaTasks(t.today, t.todos);
  const missed = isOwner() ? owed(t.today) : [];

  // The authoritative plan store. Planned vs free time and what can't fit are read from it, not from
  // the calendar mirror.
  const blocks = activeBlocks(readPlan(t.today));
  const stats = planStats(t.today);
  const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const freeMin = freeSlots(t).reduce((sum, s) => sum + (s.end - s.start), 0);
  const nowClock = new Intl.DateTimeFormat("en-GB", { timeZone: t.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
  const ahead = blocks.filter((x) => (x.status === "planned" || x.status === "running") && x.end > nowClock).sort((a, z) => a.start.localeCompare(z.start));
  const planned = ahead.length;
  const leftMin = ahead.reduce((sum, b) => sum + Math.max(0, minutes(b.end) - minutes(b.start)), 0);
  let capacity = freeMin;
  const overflow: string[] = [];
  for (const b of ahead) {
    const d = Math.max(0, minutes(b.end) - minutes(b.start));
    if (capacity >= d) capacity -= d;
    else overflow.push(`${b.start}–${b.end} ${b.title}`);
  }
  const dayEnd = process.env.PLAN_DAY_END ?? "23:00";
  // Open tasks for today that no live block carries yet — the timeline's "not on the plan" list.
  const onPlan = new Set(blocks.filter((b) => b.taskId && (b.status === "planned" || b.status === "running" || b.status === "done")).map((b) => b.taskId));
  const unplanned = tasks.filter((x) => !onPlan.has(x.id)).length;

  const dayStart = process.env.PLAN_DAY_START ?? "07:00";
  const nowItems: NowItem[] = [
    ...timed.map((e) => ({ title: e.title, start: e.start, end: e.end, kind: "event" as const })),
    ...blocks.map((b) => ({ title: b.title, start: zoned(t.today, b.start, t.tz), end: zoned(t.today, b.end, t.tz), kind: "block" as const, done: b.status === "done" || b.status === "dropped" || b.status === "moved" })),
  ];

  const week = Array.from({length:7}, (_,i)=>{
    const day=addDays(t.today,i-6);
    const {done,total}=tally(day);
    return {day,done,total};
  });
  const goalSteps = todayGoalSteps(t.today);
  const openGoals = openGoalsList();
  const ritual = dailyRitual(t.today, t.tz);
  const visionDay = dayString(userTz());
  const goalTitleById = Object.fromEntries(readGoals().map((g) => [g.id, g.title]));

  // The briefing that fits the hour; "Ask Sol" asks for that one.
  const hour = Number(nowClock.slice(0, 2));
  const slotNow: BriefSlot = hour < 12 ? "morning" : hour < 20 ? "midday" : "evening";

  return (
    <div className="mx-auto max-w-3xl">
      <DayStudio key={t.today} week={week} initial={readVisionSafe()} now={nowClock} tz={t.tz} visionDay={visionDay} owner={isOwner()} goals={openGoals} goalSteps={goalSteps} ritual={ritual} />
      {nowItems.length > 0 && <NowCard items={nowItems} dayStart={zoned(t.today, dayStart, t.tz)} dayEnd={zoned(t.today, dayEnd, t.tz)} freeMin={freeMin} tz={t.tz} />}
      {t.errors.length > 0 && <p className="mb-4 rounded-2xl border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-bad">{t.errors.join(" ")}</p>}

      {/* Clean, voice-first Today flow: daily planner (voice -> Google Calendar + TickTick) ->
          your timeline -> today's board. Secondary tools live quietly below. */}
      <OpenHash />
      <PlanDay key={replan ?? "base"} canWrite={google} ticktickConnected={ticktick} owner={isOwner()} planned={planned} initialNote={replan} goalSteps={goalSteps} carryOver={ritual.carryOver} />
      {isOwner() && <TaskSync />}

      <DayTimeline
        day={t.today}
        tz={t.tz}
        now={nowClock}
        blocks={blocks}
        events={schedule.map((e) => ({ id: `${e.id}-${e.calendar}`, title: e.title, start: e.start, end: e.end, allDay: e.allDay, link: e.link, location: e.location, calendar: e.calendar, color: e.color }))}
        tasks={Object.fromEntries(listTodos().map((x) => [x.id, { title: x.title, done: x.done }]))}
        goals={goalTitleById}
        unplanned={unplanned}
        leftMin={leftMin}
        freeMin={freeMin}
        dayEnd={dayEnd}
        overflow={overflow}
      />

      <DayBoard initial={board()} />

      <div className="mt-10 flex flex-col gap-1 border-t border-line pt-4">
        <Fold id="quick-block" label="Block one time slot manually">
          <QuickBlock day={t.today} now={nowClock} tz={t.tz} goals={openGoals} defaultOpen />
        </Fold>
        <Fold id="say" label="Quick capture (goals, habits, or events)">
          <SayIt />
        </Fold>
        <Fold id="autopilot" label="Autopilot" open={!!autopilot}>
          <AutopilotStrip initial={readAutopilot(t.today)} enabled={autopilotEnabled()} highlight={autopilot} />
        </Fold>
        <Fold label="Push tasks to tomorrow">
          <PushTomorrow tasks={tasks.map((x) => ({ id: x.id, title: x.title, overdue: t.todos.overdue.includes(x) }))} tomorrow={addDays(t.today, 1)} />
        </Fold>
        <Fold label="Day assistant and briefings">
          <AssistantPanel
            slotNow={slotNow}
            initial={{ day: t.today, chat: readChat(t.today), briefs: { morning: readBrief(t.today, "morning"), midday: readBrief(t.today, "midday"), evening: readBrief(t.today, "evening") }, pending: briefPending() }}
          />
        </Fold>
        {missed.length > 0 && (
          <Fold id="owed" label={`Review missed blocks (${missed.length})`}>
            <p className="my-2 px-1 text-sm text-muted">These blocks stay in history unless you reschedule them.</p>
            <OwedGate owed={missed} today={t.today} />
          </Fold>
        )}
        <Fold open={!!selectedTask} label="All tasks: edit, schedule, later days">
          <TodoBoard key={selectedTask?.id} selected={selectedTask} lists={t.todos} goals={t.goals.map((g) => ({ id: g.id, title: g.title }))} day={t.today} tomorrow={addDays(t.today, 1)} />
        </Fold>
        {t.tomorrow.length > 0 && (
          <Fold label={`Tomorrow on the calendar (${t.tomorrow.length})`}>
            <Panel className="overflow-hidden">
              <Day events={t.tomorrow} time={time} />
            </Panel>
          </Fold>
        )}
        {isOwner() && !ticktick && (
          <Fold id="ticktick-connect" label="Connect TickTick developer app" open={!!ticktick_error}>
            <TickTickConnect callback={callback} error={ticktick_error} />
          </Fold>
        )}
        <p className="tnum px-1 pt-2 text-xs text-faint">
          This week: {stats.weekDays} day{stats.weekDays === 1 ? "" : "s"} planned · {stats.percent}% of blocks ticked{stats.streak > 0 ? ` · ${stats.streak}-day streak` : ""}
        </p>
      </div>

    </div>
  );
}

// A folded secondary section on Today: one quiet line until opened.
function Fold({ id, label, open, children }: { id?: string; label: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details id={id} open={open} className="group scroll-mt-20">
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-1 py-2 text-[13px] text-muted hover:text-text">
        {label}
        <span className="inline-block text-faint transition-transform duration-150 group-open:rotate-90" aria-hidden>›</span>
      </summary>
      <div className="pb-4 pt-1">{children}</div>
    </details>
  );
}

function Day({ events, time, now }: { events: CalEvent[]; time: (iso: string) => string; now?: number }) {
  // The "now" marker sits before the first event that hasn't started yet.
  const nowAt = now === undefined ? -1 : events.findIndex((e) => !e.allDay && new Date(e.start).getTime() > now);
  const showNow = now !== undefined && events.some((e) => !e.allDay);
  return (
    <ol className="relative py-1">
      {/* The time rail */}
      <span className="pointer-events-none absolute top-0 bottom-0 left-[80.5px] w-px bg-line-hi" aria-hidden />
      {events.map((e, i) => {
        const past = now !== undefined && !e.allDay && new Date(e.end).getTime() <= now;
        const live = now !== undefined && !e.allDay && new Date(e.start).getTime() <= now && new Date(e.end).getTime() > now;
        const color = e.planned ? "var(--color-codex)" : (e.color ?? "var(--color-hermes)");
        return (
          <li key={`${e.id}-${e.calendar}`}>
            {showNow && i === nowAt && <NowRule tz={time} />}
            <a
              href={e.link}
              target="_blank"
              rel="noreferrer"
              className={cn("group relative flex min-h-16 items-start gap-4 px-4 py-3 transition-colors hover:bg-white/[0.025]", past && "opacity-45")}
            >
              <span className="tnum w-11 shrink-0 pt-0.5 font-mono text-[12px]">
                {e.allDay ? (
                  <span className="text-muted">all day</span>
                ) : (
                  <>
                    <span className={cn("block", live ? "text-hud" : "text-text")}>{time(e.start)}</span>
                    <span className="block text-faint">{time(e.end)}</span>
                  </>
                )}
              </span>
              {/* Node on the rail, in the event's calendar colour */}
              <span
                className={cn("relative z-[1] mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px] ring-4 ring-bg", live && "shadow-[0_0_12px_var(--color-hud)]")}
                style={{ background: live ? "var(--color-hud)" : color }}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-snug">{e.title}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  {live && <StatusPill tone="live" pulse>Now</StatusPill>}
                  {e.location && (
                    <span className="flex min-w-0 items-center gap-1">
                      <MapPin className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="truncate">{e.location}</span>
                    </span>
                  )}
                  <span className="font-mono text-[10.5px] text-faint">{e.planned ? "planned block" : e.calendar}</span>
                </span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 self-center text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
            </a>
          </li>
        );
      })}
      {showNow && nowAt === -1 && <NowRule tz={time} />}
    </ol>
  );
}

function NowRule({ tz }: { tz: (iso: string) => string }) {
  const at = tz(new Date().toISOString());
  return (
    <div className="relative flex items-center gap-4 px-4 py-1.5" role="separator" aria-label={`Now, ${at}`}>
      <span className="tnum w-11 shrink-0 font-mono text-[11px] text-hud">{at}</span>
      <span className="relative z-[1] ml-px h-2 w-2 shrink-0 rounded-full bg-hud shadow-[0_0_10px_var(--color-hud)]" aria-hidden />
      <span className="h-px flex-1 bg-[linear-gradient(90deg,var(--color-hud),transparent)]" aria-hidden />
      <span className="hud-label !text-hud">now</span>
    </div>
  );
}

export default page(TodayPage);
