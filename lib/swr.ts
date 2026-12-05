import { perTenant } from "./tenant";

// Stale-while-revalidate for slow read-only status a page shows (agent readiness, site health, GA4,
// systemd units, repo lists): the last value is returned at once and refreshed in the background, so a
// slow outside service never holds the page's first byte. Cold, it waits at most waitMs and the page
// renders without that part. Never use it for data his own actions change (plans, tasks).

type Entry = { at: number; value: unknown; pending?: Promise<void> };
const store = perTenant(() => new Map<string, Entry>());

export async function swr<T>(key: string, fn: () => Promise<T>, fallback: T, { ttlMs = 60_000, waitMs = 1500 }: { ttlMs?: number; waitMs?: number } = {}): Promise<T> {
  const map = store();
  let e = map.get(key);
  if (e && e.at && Date.now() - e.at < ttlMs) return e.value as T;
  if (!e) map.set(key, (e = { at: 0, value: fallback }));
  const entry = e;
  entry.pending ??= fn()
    .then((v) => {
      entry.value = v;
      entry.at = Date.now();
    })
    .catch(() => {
      // Keep the last good value; try again on the next request.
    })
    .finally(() => {
      entry.pending = undefined;
    });
  if (entry.at) return entry.value as T;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([entry.pending, new Promise((r) => (timer = setTimeout(r, waitMs)))]);
  clearTimeout(timer);
  return (entry.at ? entry.value : fallback) as T;
}
