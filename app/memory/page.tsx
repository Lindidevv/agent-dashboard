import { BrainStrip } from "@/components/brain-strip";
import { MemoryView } from "@/components/memory-view";
import { readBrainStatus } from "@/lib/brain";
import { listItems, readSections, slimItem } from "@/lib/library";
import { memoryPreview, memoryStats } from "@/lib/memory";
import { page } from "@/lib/guard";

export const dynamic = "force-dynamic";

// /memory?doc=… — a task made from memory links here: the note it came from, on top of the page.
async function MemoryPage({ searchParams }: { searchParams: Promise<{ doc?: string | string[] }> }) {
  const doc = (await searchParams)?.doc;
  const [stats, source] = await Promise.all([memoryStats(), typeof doc === "string" ? memoryPreview(doc) : Promise.resolve(null)]);
  return (
    <div className="mx-auto max-w-6xl">
      {source && (
        <section aria-label="The note this task came from" className="mb-6 rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            From your memory · {source.kind === "obsidian" ? "vault" : source.kind} · {source.at.slice(0, 10)}
          </p>
          <h2 className="mt-1 text-pretty text-sm font-medium">{source.title}</h2>
          <p className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-sm text-muted-foreground">
            {source.text}
            {source.more ? " …" : ""}
          </p>
          {source.href?.startsWith("obsidian://") && (
            <a href={source.href} className="mt-3 inline-block text-xs underline underline-offset-4">
              Open in Obsidian
            </a>
          )}
        </section>
      )}
      <MemoryView stats={stats} items={listItems().map(slimItem)} sections={readSections()} />
      <div className="mt-10">
        <BrainStrip status={readBrainStatus()} />
      </div>
      <div className="h-28" aria-hidden />
    </div>
  );
}

export default page(MemoryPage);
