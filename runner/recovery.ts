import { jobIds, readJob, writeJob, type Job } from "../lib/store";

// Only remove a job from recovery after its interrupted state is durable.
export class Startup {
  readonly missing = new Set<string>();
  private scanned = false;
  restore(jobs: Map<string, Job>) {
    if (!this.scanned) {
      for (const id of jobIds()) this.missing.add(id);
      this.scanned = true;
    }
    for (const id of this.missing) {
      const job = readJob(id);
      if (!job || job.id !== id) continue;
      if (job.status === "running") {
        const last = job.turns.at(-1);
        if (last && !last.endedAt)
          Object.assign(last, { endedAt: new Date().toISOString(), ok: false, result: "Interrupted by a runner restart." });
        job.status = "failed";
        job.error = job.pending
          ? "Interrupted by a runner restart. Your next reply is saved. Review it before continuing."
          : "Interrupted by a runner restart. Check what already ran before resuming.";
        try {
          writeJob(job);
        } catch {
          continue;
        }
      }
      jobs.set(id, job);
      this.missing.delete(id);
    }
  }
}
