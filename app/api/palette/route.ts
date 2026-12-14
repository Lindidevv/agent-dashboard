import { listTodos } from "@/lib/todos";
import { recallMemory } from "@/lib/memory";
import { listRepos } from "@/lib/github";
import { NextResponse } from "next/server";
import { listRooms } from "@/lib/rooms";
import { listJobs } from "@/lib/store";
import { guarded } from "@/lib/guard";

export const dynamic = "force-dynamic";

// What the command palette can jump to: recent chats and roast rooms (titles only).
async function GET_(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim().slice(0, 100);
  if (q && q.length >= 2) {
    const matches = (s: string) => s.toLowerCase().includes(q.toLowerCase());
    const [memory, repos] = await Promise.all([recallMemory(q, 4).catch(() => []), listRepos().catch(() => [])]);
    const jobs = listJobs();
    const results = [
      ...listTodos()
        .filter((t) => matches(t.title + " " + (t.notes ?? "")))
        .slice(0, 5)
        .map((t) => ({ group: "Tasks", label: t.title, hint: t.day, href: "/calendar?task=" + encodeURIComponent(t.id) + "#tasks" })),
      ...[...new Set([...repos.map((r) => r.name), ...jobs.map((j) => j.repo)])]
        .filter((name) => name && matches(name))
        .slice(0, 5)
        .map((name) => ({ group: "Projects", label: name, href: "/chat?repo=" + encodeURIComponent(name) })),
      ...jobs
        .filter((j) => matches(j.description ?? "") || j.turns.some((t) => matches(t.result ?? "") || matches(t.prompt ?? "")))
        .slice(0, 4)
        .map((j) => ({ group: "Conversation content", label: j.title, href: "/jobs/" + j.id })),
      ...memory.map((m) => ({ group: "Memory", label: m.title, hint: m.text.slice(0, 80), href: "/memory?q=" + encodeURIComponent(q) })),
    ];
    return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const chats = listJobs()
    .slice(0, 60)
    .map((j) => ({ id: j.id, title: j.title, agent: j.agent, status: j.status, href: `/jobs/${j.id}` }));
  const rooms = listRooms()
    .slice(0, 20)
    .map((r) => ({ id: r.id, title: r.task.split("\n")[0].slice(0, 140), agents: r.agents, status: r.status, href: `/room/${r.id}` }));
  return NextResponse.json({ chats, rooms });
}

export const GET = guarded(GET_, { owner: true });
