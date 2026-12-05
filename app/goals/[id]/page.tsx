import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { GoalQuickEdit } from "@/components/goal-quick-edit";
import { dayString } from "@/lib/calendar";
import { coachTz } from "@/lib/coach";
import { goalDetail, type GoalDetail } from "@/lib/goal-detail";
import { page } from "@/lib/guard";

export const dynamic = "force-dynamic";

// One goal in full (2026-12-05): where the number is against the straight line to the target, the
// milestones, what got counted and how much focus it got week by week, the mentor's orders and whether
// they got done, and the edits he makes most.

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const t = (day: string) => Date.parse(`${day}T12:00:00Z`);
const short = (day: string) => new Date(t(day)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// Outcome against the straight line from baseline to target. One measure, one axis; the target line is
// neutral and dashed, the logged values a 2px line with 8px points; both are named in the legend.
function OutcomeChart({ d, today }: { d: GoalDetail; today: string }) {
  const p = d.plan!;
  const start = p.createdAt.slice(0, 10);
  const days = [start, p.outcome.by, today, ...d.outcome.map((o) => o.day)];
  const x0 = Math.min(...days.map(t));
  const x1 = Math.max(...days.map(t), x0 + 86_400_000);
  const vals = [p.outcome.baseline, p.outcome.target, ...d.outcome.map((o) => o.value)];
  const lo = Math.min(0, ...vals);
  const hi = Math.max(...vals, lo + 1);
  const W = 640, H = 220, L = 44, R = 12, T = 12, B = 26;
  const X = (day: string) => L + ((t(day) - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const unit = p.outcome.unit ? ` ${p.outcome.unit}` : "";
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => Math.round(v));
  const path = d.outcome.map((o, i) => `${i ? "L" : "M"}${X(o.day).toFixed(1)},${Y(o.value).toFixed(1)}`).join(" ");
  return (
    <figure>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted" aria-hidden>
        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-hud" /> Logged</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-dashed border-faint" /> Straight line to target</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${p.outcome.label}: ${d.outcome.length ? `last logged ${d.outcome.at(-1)!.value}${unit}` : "nothing logged yet"}, target ${p.outcome.target}${unit} by ${p.outcome.by}`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="rgb(255 255 255 / 0.07)" />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--color-faint)" className="tnum">{v.toLocaleString("en")}</text>
          </g>
        ))}
        <text x={L} y={H - 6} fontSize="11" fill="var(--color-faint)">{short(start)}</text>
        <text x={W - R} y={H - 6} textAnchor="end" fontSize="11" fill="var(--color-faint)">{short(p.outcome.by)}</text>
        <line x1={X(today)} x2={X(today)} y1={T} y2={H - B} stroke="rgb(255 255 255 / 0.18)" />
        <text x={X(today) + 4} y={T + 10} fontSize="11" fill="var(--color-muted)">today</text>
        <line x1={X(start)} y1={Y(p.outcome.baseline)} x2={X(p.outcome.by)} y2={Y(p.outcome.target)} stroke="var(--color-faint)" strokeWidth="2" strokeDasharray="5 5" />
        <text x={X(p.outcome.by) - 4} y={Y(p.outcome.target) - 6} textAnchor="end" fontSize="11" fill="var(--color-muted)">{p.outcome.target.toLocaleString("en")}{unit}</text>
        {path && <path d={path} fill="none" stroke="var(--color-hud)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {d.outcome.map((o, i) => (
          <g key={`${o.day}-${i}`}>
            <circle cx={X(o.day)} cy={Y(o.value)} r="4" fill="var(--color-hud)" stroke="var(--color-bg-raised)" strokeWidth="2" />
            {/* A bigger invisible target than the dot, so the hover lands. */}
            <circle cx={X(o.day)} cy={Y(o.value)} r="12" fill="transparent">
              <title>{`${short(o.day)}: ${o.value.toLocaleString("en")}${unit}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      {d.outcome.length > 0 && (
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-[13px] text-muted hover:text-text">Every logged value</summary>
          <table className="tnum text-[13px]">
            <tbody>
              {d.outcome.map((o, i) => (
                <tr key={`${o.day}-${i}`}>
                  <td className="pr-6 font-mono text-faint">{o.day}</td>
                  <td>{o.value.toLocaleString("en")}{unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

async function GoalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const today = dayString(coachTz());
  const d = goalDetail(decodeURIComponent(id), today);
  if (!d) notFound();
  const { goal, plan, weeks, orders, open } = d;
  const target = goal.weeklyMin ?? 0;
  const maxMin = Math.max(target, ...weeks.map((w) => w.focusMin), 1);
  const doneOrders = orders.filter((o) => o.done === true).length;
  const known = orders.filter((o) => o.done !== null).length;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <Link href="/goals" className="-my-2 flex min-h-11 w-fit items-center gap-1.5 text-[13px] text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Goals
      </Link>
      <header>
        <p className="hud-label mb-2 !text-[10.5px]">{goal.horizon === "now" ? "Now" : goal.horizon === "short" ? "Short term" : "Long term"}{goal.due ? ` · due ${goal.due}` : ""}{goal.done ? " · done" : ""}</p>
        <h1 className="text-balance text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]">{goal.title}</h1>
        {goal.why && <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-muted">Why: {goal.why}</p>}
      </header>

      <section aria-labelledby="edit-title" className="panel p-5 sm:p-6">
        <h2 id="edit-title" className="mb-3 text-[1.05rem] font-semibold">Change</h2>
        <GoalQuickEdit goal={goal} />
      </section>

      {plan ? (
        <section aria-labelledby="outcome-title" className="panel p-5 sm:p-6">
          <h2 id="outcome-title" className="text-[1.05rem] font-semibold">{plan.outcome.label}</h2>
          <p className="mt-1 mb-4 text-[13px] text-muted">
            From {plan.outcome.baseline.toLocaleString("en")} to {plan.outcome.target.toLocaleString("en")}{plan.outcome.unit ? ` ${plan.outcome.unit}` : ""} by {plan.outcome.by}{plan.lockedAt ? "" : " · plan not locked yet"}
          </p>
          <OutcomeChart d={d} today={today} />
          {d.outcome.length === 0 && <p className="mt-2 text-[13px] text-warn">Nothing logged yet. Tell the mentor the number and the line fills in.</p>}
        </section>
      ) : (
        <section className="panel p-5 text-[14px] text-muted sm:p-6">
          No plan yet. <Link href="/goals#plans" className="underline underline-offset-4 hover:text-text">Plan it with the mentor</Link> and this page shows the number against the target.
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="focus-title" className="panel p-5 sm:p-6">
          <h2 id="focus-title" className="text-[1.05rem] font-semibold">Focus by week</h2>
          <p className="mt-1 mb-4 text-[13px] text-muted">{target ? `Target ${fmtMin(target)} a week.` : "No weekly target set."} Done blocks and finished tasks.</p>
          <ol className="flex flex-col gap-1.5">
            {weeks.map((w) => (
              <li key={w.start} className="grid grid-cols-[64px_1fr_60px] items-center gap-3 text-[13px]" title={`Week of ${short(w.start)}: ${fmtMin(w.focusMin)}`}>
                <span className="tnum font-mono text-[11.5px] text-faint">{short(w.start)}</span>
                <span className="relative h-2.5 rounded-full bg-white/5">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-hud" style={{ width: `${(w.focusMin / maxMin) * 100}%` }} />
                  {target > 0 && <span className="absolute inset-y-[-3px] w-0.5 bg-faint" style={{ left: `${(target / maxMin) * 100}%` }} aria-hidden />}
                </span>
                <span className={`tnum text-right ${target && w.focusMin >= target ? "text-ok" : "text-muted"}`}>{fmtMin(w.focusMin)}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="orders-title" className="panel p-5 sm:p-6">
          <h2 id="orders-title" className="text-[1.05rem] font-semibold">The mentor&apos;s orders, last 14 days</h2>
          <p className="mt-1 mb-3 text-[13px] text-muted">{orders.length ? `${doneOrders} of ${known} done${known < orders.length ? ` · ${orders.length - known} not tracked as tasks` : ""}` : "No orders for this goal yet."}</p>
          <ul className="flex flex-col gap-2">
            {orders.slice(0, 20).map((o, i) => (
              <li key={`${o.day}-${i}`} className="flex items-baseline gap-2.5 text-[14px]">
                <span className="tnum w-[52px] shrink-0 font-mono text-[11.5px] text-faint">{short(o.day)}</span>
                <span className={o.done === true ? "text-muted line-through decoration-white/30" : ""}>{o.title}</span>
                <span className={`ml-auto shrink-0 text-[12px] ${o.done === true ? "text-ok" : o.done === false ? "text-warn" : "text-faint"}`}>{o.done === true ? "done" : o.done === false ? "not done" : "—"}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {plan && (plan.milestones.length > 0 || plan.indicators.length > 0) && (
        <div className="grid gap-5 lg:grid-cols-2">
          {plan.milestones.length > 0 && (
            <section aria-labelledby="ms-title" className="panel p-5 sm:p-6">
              <h2 id="ms-title" className="mb-3 text-[1.05rem] font-semibold">Milestones</h2>
              <ol className="flex flex-col gap-2">
                {plan.milestones.map((m) => {
                  const past = m.by < today;
                  return (
                    <li key={`${m.by}${m.label}`} className="flex items-baseline gap-2.5 text-[14px]">
                      <span className={`tnum w-[84px] shrink-0 font-mono text-[11.5px] ${past ? "text-faint" : "text-muted"}`}>{m.by}</span>
                      <span className={past ? "text-muted" : ""}>{m.label}{m.value !== undefined ? ` (${m.value.toLocaleString("en")})` : ""}</span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {plan.indicators.length > 0 && (
            <section aria-labelledby="ind-title" className="panel overflow-x-auto p-5 sm:p-6">
              <h2 id="ind-title" className="mb-3 text-[1.05rem] font-semibold">What you counted, week by week</h2>
              <table className="tnum w-full text-[13px]">
                <thead>
                  <tr className="text-left text-faint">
                    <th className="pb-2 font-normal">Week of</th>
                    {plan.indicators.map((i) => (
                      <th key={i.key} className="pb-2 pl-3 text-right font-normal">{i.label} <span className="text-faint">/ {i.weekly}</span></th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.slice(-6).map((w) => (
                    <tr key={w.start} className="border-t border-line">
                      <td className="py-1.5 font-mono text-[11.5px] text-faint">{short(w.start)}</td>
                      {plan.indicators.map((i) => {
                        const v = w.indicators[i.key] ?? 0;
                        return <td key={i.key} className={`py-1.5 pl-3 text-right ${v >= i.weekly ? "text-ok" : v ? "text-text" : "text-faint"}`}>{v}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}

      {plan && (plan.strategy || plan.assumes.length > 0) && (
        <section aria-labelledby="strat-title" className="panel p-5 sm:p-6">
          <h2 id="strat-title" className="mb-2 text-[1.05rem] font-semibold">The plan&apos;s read</h2>
          {plan.strategy && <p className="max-w-prose text-[14px] leading-relaxed whitespace-pre-line text-muted">{plan.strategy}</p>}
          {plan.assumes.length > 0 && (
            <>
              <p className="mt-4 text-[13px] font-medium">It assumes</p>
              <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-[14px] text-muted">
                {plan.assumes.map((a) => <li key={a}>{a}</li>)}
              </ul>
            </>
          )}
        </section>
      )}

      <section aria-labelledby="tasks-title" className="panel p-5 sm:p-6">
        <h2 id="tasks-title" className="mb-3 text-[1.05rem] font-semibold">Open tasks for it</h2>
        {open.length ? (
          <ul className="flex flex-col gap-1.5">
            {open.map((x) => (
              <li key={x.id} className="flex items-baseline justify-between gap-3 text-[14px]">
                <span>{x.title}</span>
                <span className="tnum shrink-0 font-mono text-[12px] text-faint">{fmtMin(x.estimateMin)}{x.due ? ` · ${x.due}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">None open. <Link href="/goals" className="underline underline-offset-4 hover:text-text">Add one from Goals</Link>.</p>
        )}
      </section>
    </div>
  );
}

export default page(GoalPage);
