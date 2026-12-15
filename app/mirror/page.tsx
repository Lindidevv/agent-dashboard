import Link from "next/link";
import { Horizon } from "@/components/horizon";
import { LockKeyhole } from "lucide-react";
import { FaceUpload } from "@/components/face-upload";
import { Reflection } from "@/components/reflection";
import { coachNow } from "@/lib/coach";
import { addDays } from "@/lib/calendar";
import { readVision } from "@/lib/vision";
import { faceSet } from "@/lib/face";
import { readReckoning, wall } from "@/lib/reckoning";
import { tally } from "@/lib/day-tally";
import { page } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Private mirror" };
const label = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
async function MirrorPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const today = coachNow().day;
  const requested = (await searchParams).day;
  const day =
    requested &&
    /^\d{4}-\d\d-\d\d$/.test(requested) &&
    requested <= today &&
    requested >= "2000-01-01" &&
    Number.isFinite(Date.parse(requested)) &&
    addDays(requested, 0) === requested
      ? requested
      : today;
  const record = readReckoning(day);
  const stats = tally(day);
  const visions = readVision().filter((i) => !i.createdDay || i.createdDay <= day);
  const archived = day !== today && !stats.total;
  const done = (archived ? (record?.itemsDone ?? 0) : stats.done) + visions.filter((i) => i.completed.includes(day)).length;
  const total = (archived ? (record?.itemsTotal ?? 0) : stats.total) + visions.length;
  const next = stats.items.find((x) => !x.done);
  const photo = faceSet();
  return (
    <div className="mx-auto max-w-2xl py-5">
      <header className="dawn-cover">
        <Horizon value={done/Math.max(1,total)}/>
        <div className="flex items-center gap-2 text-sm text-muted">
        <LockKeyhole size={15} /> Only you
      </div>
      <h1 className="mt-3 text-5xl font-medium tracking-tight">Mirror</h1>
      </header>
      <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl">{label(day)}</h2>
        <form className="flex items-center gap-2">
          <input
            className="rounded-lg border border-line-hi p-2"
            type="date"
            aria-label="Reflection date"
            key={day}
            name="day"
            defaultValue={day}
            min="2000-01-01"
            max={today}
          />
          <button className="dawn-tool">View</button>
        </form>
      </div>
      <div className="mt-4 flex items-center gap-5 border-y border-line-hi py-5">
        {photo && <img src="/api/mirror/face" className="h-20 w-20 rounded-full object-cover" alt="Your mirror portrait" />}
        <div>
          <p className="text-2xl text-[#ffac77]">{total ? done + " of " + total + " finished" : "No items planned"}</p>
          <p className="mt-2 break-words text-muted">
            {day === today && next
              ? "Try one small step on “" + next.title + "”."
              : total && done === total
                ? "Everything on your list is done."
                : "Take a moment if it helps."}
          </p>
        </div>
      </div>
      <Reflection key={day} day={day} initial={record?.answer ?? ""} />
      <details className="mt-9">
        <summary className="cursor-pointer py-3 text-muted">Eight weeks of reflections</summary>
        <div className="grid grid-cols-7 gap-1">
          {wall(56).map((d) => (
            <Link
              key={d.day}
              href={"/mirror?day=" + d.day}
              aria-label={label(d.day) + (d.answered ? ", saved" : "")}
              aria-current={day === d.day ? "date" : undefined}
              className={
                "grid h-10 place-items-center rounded-lg text-sm hover:ring-1 aria-current:ring-2 " +
                (d.answered ? "bg-[#ffac77] text-black" : "bg-panel-hi")
              }
            >
              {Number(d.day.slice(-2))}
            </Link>
          ))}
        </div>
      </details>
      <details>
        <summary className="cursor-pointer py-3 text-muted">Mirror photo</summary>
        <FaceUpload set={photo} />
      </details>
      <Link href="/calendar" className="mt-6 inline-block underline underline-offset-4">
        Back to Today
      </Link>
    </div>
  );
}
export default page(MirrorPage, { owner: true });
