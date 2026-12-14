import { guarded } from "@/lib/guard";
import { controlSnapshot } from "@/lib/control";
import { approvalFor } from "@/lib/chat-live";
import { pushInbox, readJob, retryRequest } from "@/lib/store";

export const dynamic = "force-dynamic";
export const GET = guarded(async () => Response.json(controlSnapshot(), { headers: { "Cache-Control": "private, no-store" } }), { owner: true });

export const POST = guarded(
  async (request: Request) => {
    const body = await request.json().catch(() => null);
    const conflict = () => Response.json({ error: "This request changed. Refresh to review it." }, { status: 409 });
    if (typeof body?.id !== "string") return Response.json({ error: "Missing ID" }, { status: 400 });
    if (body.action === "retry") {
      try {
        retryRequest(body.id);
      } catch {
        return conflict();
      }
    } else {
      const job = readJob(body.id);
      if (!job || job.id !== body.id || job.updatedAt !== body.revision || (job.owner && job.owner !== "vps")) return conflict();
      const eventId = "control-" + job.id + "-" + job.updatedAt;
      const item = { jobId: job.id, eventId, revision: job.updatedAt };
      if (body.action === "stop" && ["running", "queued"].includes(job.status)) pushInbox({ ...item, kind: "cancel" });
      else if (body.action === "resume" && job.status === "failed" && job.pending) pushInbox({ ...item, kind: "resume-saved" });
      else if (body.action === "resume" && ["failed", "cancelled"].includes(job.status))
        pushInbox({
          ...item,
          kind: "reply",
          prompt: "Review what already ran. Resume the unfinished work without repeating completed actions.",
        });
      else if (approvalFor(job) && ["approve", "decline"].includes(body.action))
        pushInbox({
          ...item,
          kind: "reply",
          decision: body.action,
          prompt:
            body.action === "approve"
              ? "I approve only your last explicit request: " + approvalFor(job)
              : "I decline your last request. Do not perform that action. Report what remains.",
        });
      else return conflict();
    }
    return Response.json({ accepted: true }, { status: 202 });
  },
  { owner: true },
);
