import { coachNow } from "../lib/coach";
import { mailConnected, refreshMail, sortMail } from "../lib/gmail";
import { refreshImportantMailTasks } from "../lib/mail-actions";

// Every 10 minutes: fetch the inbox and sort anything new into piles, so the Inbox is ready before
// Lind opens it.
const EVERY = 10 * 60_000;
let last = 0;
let busy = false;
const log = (...a: unknown[]) => console.log(new Date().toISOString(), "mail:", ...a);

export function mailTick() {
  if (busy || Date.now() - last < EVERY || !mailConnected()) return;
  last = Date.now();
  busy = true;
  void (async () => {
    const { messages, error } = await refreshMail();
    // One broken account must not stop the others: log it and carry on with what came in.
    if (error) log("refresh", error);
    if (error && !messages.length) return;
    const day = coachNow().day;
    let left = 0;
    try {
      // A large unsorted inbox cannot starve requests the sorter already found.
      const sorted = await sortMail(false, 24);
      left = sorted.left;
      if (sorted.sorted || left) log(`sorted ${sorted.sorted} of ${messages.length}${left ? `, ${left} still unsorted` : ""}`);
    } catch (e) {
      log("sort", e instanceof Error ? e.message : e);
    }
    if (left) last = Date.now() - EVERY + 2 * 60_000;
    // Save tasks independently of a Today visit, then let the normal TickTick sync deliver them.
    const { classified, added } = await refreshImportantMailTasks(day);
    if (classified || added) log(`classified ${classified}, created ${added} important email tasks`);
  })()
    .catch((e) => log(e instanceof Error ? e.message : e))
    .finally(() => (busy = false));
}
