import { BuddyView } from "@/components/buddy-view";
import { readProfile, readThread } from "@/lib/buddy";
import { coachNow } from "@/lib/coach";
import { discipline } from "@/lib/discipline";
import { todayGoalSteps } from "@/lib/goal-bridge";
import { readJournal, recentJournal, vaultWritable } from "@/lib/journal";
import { page } from "@/lib/guard";
import { currentTenant } from "@/lib/tenant";
import { readVisionSafe } from "@/lib/vision";

export const dynamic = "force-dynamic";

// The Buddy (v5.1): your journal and a coach-friend who knows your goals, vision board and days.
async function BuddyPage({ searchParams }: { searchParams: Promise<{ journal?: string; ask?: string }> }) {
  const day = coachNow().day;
  const { journal, ask } = await searchParams;
  return (
    <div className="mx-auto max-w-3xl pb-24">
      <BuddyView
        name={currentTenant().name}
        day={day}
        initialThread={readThread().slice(-80)}
        today={readJournal(day)}
        week={recentJournal(day, 7)}
        focusJournal={journal === "1"}
        initialAsk={ask?.trim() || undefined}
        visions={readVisionSafe()}
        goalSteps={todayGoalSteps(day)}
        profileAt={readProfile().at ?? null}
        obsidian={vaultWritable()}
        locked={currentTenant().owner ? (({ score, label }) => ({ score, label }))(discipline(day)) : undefined}
      />
    </div>
  );
}

export default page(BuddyPage);
