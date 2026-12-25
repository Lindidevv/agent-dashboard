import { NextResponse } from "next/server";
import { readPlan, setBlockStatus, type BlockAction } from "@/lib/plan-store";
import { finishLinkedBlock, finishTodo } from "@/lib/todo-actions";
import { guarded } from "@/lib/guard";

const ACTIONS: BlockAction[] = ["start", "done", "blocked", "planned", "move"];

// { day, id, action } → the authoritative per-day plan store. Calendar/vault are not touched.
async function POST_(request: Request) {
  const b = (await request.json().catch(() => null)) as {
    day?: string;
    id?: string;
    action?: string;
    completeTask?: boolean;
    reopenTask?: boolean;
  } | null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b?.day ?? "") || !b?.id || !ACTIONS.includes(b.action as BlockAction)) {
    return NextResponse.json({ error: "day, id and a valid action are required." }, { status: 400 });
  }
  if (b.action === "planned" && b.reopenTask) {
    const existing = readPlan(b.day!)?.blocks.find((x) => x.id === b.id);
    if (existing?.taskId) await finishTodo(existing.taskId, false);
  }
  const completed = b.action === "done" && b.completeTask ? await finishLinkedBlock(b.day!, b.id!) : null;
  const plan = b.action === "done" && b.completeTask ? completed?.plan : setBlockStatus(b.day!, b.id!, b.action as BlockAction);
  if (!plan) return NextResponse.json({ error: "That block or its task is no longer in the plan." }, { status: 404 });
  return NextResponse.json({ ok: true, plan, warning: completed?.warning });
}

export const POST = guarded(POST_);
