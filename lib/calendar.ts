import fs from "node:fs";
import path from "node:path";
import { googleToken, listAccounts } from "./accounts";

import { tryFileLease } from "./async-file-lease";
import { dataDir, isOwner, perTenant, userTz } from "./tenant";
import { icsConnected, icsEvents } from "./ics";
import { readSubscriptions } from "./notifications";

// Google Calendar for the day's agenda and add-by-voice (developers.google.com/workspace/calendar/api/v3).
// The refresh token comes from handoff/google-auth.mjs on Lind's PC, which posts it to
// /api/calendar/token; it lives in data/google.json (mode 600) and never reaches the browser.

export type GoogleCreds = { client_id: string; client_secret: string; refresh_token: string; scopes?: string[] };

export type CalEvent = {
  id: string;
  title: string;
  start: string; // ISO date-time, or YYYY-MM-DD for all-day
  end: string;
  allDay: boolean;
  location?: string;
  link?: string;
  calendar: string;
  color?: string;
  transparent?: boolean; // shown on the calendar, but marked Free
  planned?: boolean; // a time block written by "Plan my day"
};

export type EventDraft = { title: string; date: string; start?: string; end?: string; allDay: boolean; location?: string; notes?: string };

const credsFile = () => path.join(dataDir(), "google.json");
const API = "https://www.googleapis.com/calendar/v3";

export function forgetCreds() {
  fs.rmSync(credsFile(), { force: true });
  tokenCache().token = null;
}

export function saveCreds(c: GoogleCreds) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(`${credsFile()}.tmp`, JSON.stringify(c), { mode: 0o600 });
  fs.renameSync(`${credsFile()}.tmp`, credsFile());
  tokenCache().token = null;
}

function readCreds(): GoogleCreds | null {
  try {
    const c = JSON.parse(fs.readFileSync(credsFile(), "utf8"));
    return c?.refresh_token && c?.client_id ? c : null;
  } catch {
    return null;
  }
}

export const calendarConnected = () => readCreds() !== null;
// Events can be read (Google, or a calendar's private .ics link); only Google can be written to.
export const calendarReadable = () => calendarConnected() || icsConnected();
// Gmail needs its own scope; older sign-ins only granted Calendar.
export const gmailConnected = () => !!readCreds()?.scopes?.some((s) => s.includes("gmail"));

// One access token per account: never hand one account's Google token to another.
const tokenCache = perTenant(() => ({ token: null as { value: string; until: number } | null }));

export async function accessToken(): Promise<string> {
  const cached = tokenCache().token;
  if (cached && Date.now() < cached.until) return cached.value;
  const c = readCreds();
  if (!c) throw new Error("Google Calendar isn't connected yet.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error_description?: string } | null;
  if (!res.ok || !body?.access_token) throw new Error(`Google sign-in expired — ${isOwner() ? "run google-auth again" : "connect Google Calendar again in Settings"} (${body?.error_description ?? res.status}).`);
  tokenCache().token = { value: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 120) * 1000 };
  return body.access_token;
}

export async function gcal<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${url}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    cache: "no-store",
    signal: init?.signal ?? AbortSignal.timeout(15_000),
  });
  if (res.status === 204) return null as T; // DELETE answers with no body
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) throw new Error(`Google Calendar: ${body?.error?.message ?? res.status}`);
  return body;
}

const tzCache = perTenant(() => ({ tz: null as string | null }));
export async function timeZone(): Promise<string> {
  const c = tzCache();
  if (!calendarConnected()) return userTz();
  c.tz ??= (await gcal<{ timeZone?: string }>("/calendars/primary").catch(() => null))?.timeZone ?? userTz();
  return c.tz;
}

// Offset like "+01:00" for a zone at a moment, so day bounds are midnight in Lind's zone, not the VPS's.
function offset(tz: string, at: Date): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = name.match(/GMT([+-]\d{2}):?(\d{2})?/);
  return m ? `${m[1]}:${m[2] ?? "00"}` : "+00:00";
}

export const dayString = (tz: string, at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(at); // YYYY-MM-DD

export function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type GEvent = {
  id: string;
  reminders?: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] };
  extendedProperties?: { private?: Record<string, string> };
  status?: string;
  transparency?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
};

type CalendarPage<T> = { items?: T[]; nextPageToken?: string };
type CalendarEntry = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; selected?: boolean; primary?: boolean };

// Do not interpret a failed or truncated event list as an empty calendar when planning. Other
// readers (Today overview, assistant) can still show what is available.
async function listCalendarPages<T>(q: URLSearchParams, read: (query: URLSearchParams) => Promise<CalendarPage<T>>, strict: boolean, requireFirstPage = false): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  try {
    do {
      if (token) q.set("pageToken", token);
      const page = await read(q);
      if (!page || typeof page !== "object" || (page.items != null && !Array.isArray(page.items))) throw new Error("Invalid calendar page");
      items.push(...(page.items ?? []));
      token = page.nextPageToken;
      if (token) {
        if (seen.size >= 10 || seen.has(token)) throw new Error("Incomplete calendar pagination");
        seen.add(token);
      }
    } while (token);
  } catch (error) {
    if (requireFirstPage && !token) throw error;
    if (strict) {
      const reason = error instanceof Error ? error.message : "";
      if (/sign-in expired/i.test(reason)) throw new Error("Google sign-in expired.");
      if (/secondary Google/i.test(reason)) throw new Error("A secondary Google calendar is unavailable.");
      if (/insufficient|forbidden|permission|\b403\b/i.test(reason)) throw new Error("Google Calendar access denied.");
      throw new Error("A connected calendar could not be read completely.");
    }
  }
  return items.filter(Boolean);
}

// Events from every calendar Lind has switched on in Google Calendar, for `days` days from today.
export async function agenda(days = 2, { strict = false }: { strict?: boolean } = {}): Promise<{ tz: string; today: string; events: CalEvent[]; skipped?: string[] }> {
  const tz = await timeZone();
  const today = dayString(tz);
  const from = `${today}T00:00:00${offset(tz, new Date(`${today}T12:00:00Z`))}`;
  const last = addDays(today, days);
  const to = `${last}T00:00:00${offset(tz, new Date(`${last}T12:00:00Z`))}`;
  const sort = (a: CalEvent, b: CalEvent) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1);
  const cachedLinks = () => icsEvents(Date.parse(from), Date.parse(to), tz, { strict });
  if (!calendarConnected()) return { tz, today, events: cachedLinks().sort(sort) };

  const directory = await listCalendarPages<CalendarEntry>(
    new URLSearchParams({ minAccessRole: "reader", maxResults: "250" }),
    (q) => gcal<CalendarPage<CalendarEntry>>(`/users/me/calendarList?${q}`),
    strict, true, // still surface connection errors when the first directory page cannot be read
  );
  const cals = directory.filter((c) => c.selected || c.primary);
  if (strict && !cals.length) throw new Error("No selected Google calendars could be verified.");
  const query = () => new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "250", timeZone: tz });
  const all = await Promise.all(
    cals.map(async (c) => {
      const events = await listCalendarPages<GEvent>(query(), (q) => gcal<CalendarPage<GEvent>>(`/calendars/${encodeURIComponent(c.id)}/events?${q}`), strict);
      return events.filter((e) => e.status !== "cancelled").map((e): CalEvent => ({
        id: e.id,
        title: e.summary ?? "(busy)",
        start: e.start?.dateTime ?? e.start?.date ?? "",
        end: e.end?.dateTime ?? e.end?.date ?? "",
        allDay: !e.start?.dateTime,
        location: e.location,
        link: e.htmlLink,
        calendar: c.primary ? "Personal" : (c.summaryOverride ?? c.summary ?? ""),
        color: c.backgroundColor,
        transparent: e.transparency === "transparent" || undefined,
        planned: !!e.extendedProperties?.private?.[PLAN_KEY],
      }));
    }),
  );
  // Extra Gmail accounts' primary calendars join the day, labelled with the address. 2026-12-07: an
  // extra account whose sign-in expired is skipped and named (skipped), not a reason to plan nothing:
  // two expired extras stopped every Autopilot plan for three days. The main calendar stays strict.
  const skipped: string[] = [];
  const extra = await Promise.all(
    listAccounts()
      .filter((a) => a.provider === "google" && a.scopes?.some((x) => x.includes("calendar")))
      .map(async (a) => {
        let token: string;
        try {
          token = await googleToken(a);
        } catch {
          skipped.push(a.email);
          return [];
        }
        const events = await listCalendarPages<GEvent>(query(), async (q) => {
          const res = await fetch(`${API}/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
          if (!res.ok) throw new Error("A secondary Google calendar is unavailable.");
          return (await res.json()) as CalendarPage<GEvent>;
        }, strict);
        return events.filter((e) => e.status !== "cancelled").map((e): CalEvent => ({ id: `${a.id}:${e.id}`, title: e.summary ?? "(busy)", start: e.start?.dateTime ?? e.start?.date ?? "", end: e.end?.dateTime ?? e.end?.date ?? "", allDay: !e.start?.dateTime, location: e.location, link: e.htmlLink, transparent: e.transparency === "transparent" || undefined, calendar: a.email }));
      }),
  );
  // 2026-12-07: one event, once. The same calendar reached twice (the main account also added as an
  // extra, or a calendar shared into another) showed every lecture and plan block double, and a copy
  // without the plan tag counted as a fixed appointment. The first copy wins: the main calendars come
  // first and carry the plan tag.
  const seen = new Set<string>();
  const events = [...all.flat(), ...extra.flat(), ...(strict ? cachedLinks() : [])].filter((e) => {
    const key = `${e.title.trim().toLowerCase()}|${Date.parse(e.start) || e.start}|${Date.parse(e.end) || e.end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort(sort);
  if (strict && events.some((e) => !(Date.parse(e.end) >= Date.parse(e.start)))) {
    throw new Error("A connected calendar returned an event with missing or invalid times.");
  }
  return { tz, today, events, skipped };
}

// Plan blocks are ordinary events on the primary calendar, tagged so a re-plan can replace them.
export const PLAN_KEY = "agentDashPlan";
// blockId is stable across replans (day + start + title); goalId links a focus block to 100 - Me/Goals.md.
export type PlanBlock = {
  blockId: string;
  start: string;
  end: string;
  title: string;
  kind: "task" | "focus" | "break" | "routine";
  taskId?: string;
  projectId?: string;
  goalId?: string;
  pinned?: boolean;
};
const PLAN_COLOR: Record<PlanBlock["kind"], string> = { task: "9", focus: "3", break: "2", routine: "8" }; // blueberry, grape, sage, graphite

// Reconcile only our tagged time blocks. Keep appointments and past/started sessions intact.
// Upsert before removing superseded blocks, so a failed request cannot erase the whole day's plan.
export async function replacePlan(day: string, blocks: PlanBlock[]) {
  const release = tryFileLease(`calendar-${day}`);
  if (!release) throw new Error("Calendar sync is already running; it will retry.");
  try { await reconcilePlan(day, blocks); } finally { release(); }
}

async function reconcilePlan(day: string, blocks: PlanBlock[]) {
  const tz = await timeZone();
  const from = `${day}T00:00:00${offset(tz, new Date(`${day}T12:00:00Z`))}`;
  const last = addDays(day, 1);
  const to = `${last}T00:00:00${offset(tz, new Date(`${last}T12:00:00Z`))}`;
  const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", privateExtendedProperty: `${PLAN_KEY}=${day}`, maxResults: "250" });
  const old: GEvent[] = [];
  let page: string | undefined;
  do {
    if (page) q.set("pageToken", page);
    const data = await gcal<{ items?: GEvent[]; nextPageToken?: string }>(`/calendars/primary/events?${q}`);
    old.push(...(data.items ?? []).filter((e) => e.status !== "cancelled")); page = data.nextPageToken;
  } while (page);
  const keep = new Set<string>();
  for (const b of blocks) {
    const existing = old.find((e) => e.extendedProperties?.private?.blockId === b.blockId);
    if (existing) keep.add(existing.id);
    // A running or past session is history, not a future reservation to rewrite or recreate.
    if (`${day}T${b.start}` < new Intl.DateTimeFormat("sv-SE", { timeZone: tz, dateStyle: "short", timeStyle: "short" }).format(new Date()).replace(" ", "T")) continue;
    await insertBlock(day, b, tz, existing);
  }
  for (const e of old) if (!keep.has(e.id) && new Date(e.start?.dateTime ?? 0).getTime() > Date.now()) {
    await gcal(`/calendars/primary/events/${encodeURIComponent(e.id)}`, { method: "DELETE" });
  }
}

async function insertBlock(day: string, b: PlanBlock, tz: string, existing?: GEvent) {
  const endDay = b.end > b.start ? day : addDays(day, 1);
  const description = b.taskId
    ? `Task time block · reserve time for work; complete the task separately.\nTask: ${b.taskId}\nhttps://agents.383ks.com/calendar`
    : `${b.kind === "break" ? "Break" : b.kind === "routine" ? "Routine" : "Focus time"} · planned on agents.383ks.com`;
  // One ping per block: the Coach's push when a phone is subscribed, Google's popups only when none is.
  const popups = b.kind === "break" || readSubscriptions().length ? [] : [{ method: "popup", minutes: 10 }, { method: "popup", minutes: 0 }];
  if (existing && existing.summary === b.title && existing.description === description &&
      (existing.reminders?.overrides?.length ?? 0) === popups.length &&
      existing.start?.dateTime?.slice(0, 16) === `${day}T${b.start}` && existing.end?.dateTime?.slice(0, 16) === `${endDay}T${b.end}` &&
      (existing.extendedProperties?.private?.taskId || undefined) === b.taskId) return;
  await gcal(existing ? `/calendars/primary/events/${encodeURIComponent(existing.id)}` : "/calendars/primary/events", {
    method: existing ? "PATCH" : "POST",
    body: JSON.stringify({
      summary: b.title, colorId: PLAN_COLOR[b.kind] ?? "9", description,
      start: { dateTime: `${day}T${b.start}:00`, timeZone: tz },
      end: { dateTime: `${endDay}T${b.end}:00`, timeZone: tz },
      reminders: { useDefault: false, overrides: popups },
      extendedProperties: { private: { [PLAN_KEY]: day, blockId: b.blockId, taskId: b.taskId ?? "" } },
    }),
  });
}

export async function mirrorBlock(day: string, b: PlanBlock) {
  if (!calendarConnected()) return false;
  const release = tryFileLease(`calendar-${day}`);
  if (!release) throw new Error("Calendar sync is already running; it will retry.");
  try {
    const q = new URLSearchParams({ privateExtendedProperty: `blockId=${b.blockId}`, maxResults: "10" });
    const old = await gcal<{ items?: GEvent[] }>(`/calendars/primary/events?${q}`);
    await insertBlock(day, b, await timeZone(), old.items?.find((e) => e.status !== "cancelled"));
    return true;
  } finally { release(); }
}

export async function createEvent(d: EventDraft): Promise<CalEvent> {
  const tz = await timeZone();
  const body = d.allDay || !d.start
    ? { summary: d.title, description: d.notes, location: d.location, start: { date: d.date }, end: { date: addDays(d.date, 1) } }
    : {
        summary: d.title,
        description: d.notes,
        location: d.location,
        start: { dateTime: `${d.date}T${d.start}:00`, timeZone: tz },
        // An end before the start means it runs past midnight.
        end: { dateTime: `${d.end && d.end > d.start ? d.date : addDays(d.date, 1)}T${d.end ?? d.start}:00`, timeZone: tz },
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 30 }, { method: "popup", minutes: 10 }] },
      };
  const e = await gcal<GEvent>("/calendars/primary/events", { method: "POST", body: JSON.stringify(body) });
  return {
    id: e.id,
    title: e.summary ?? d.title,
    start: e.start?.dateTime ?? e.start?.date ?? "",
    end: e.end?.dateTime ?? e.end?.date ?? "",
    allDay: !e.start?.dateTime,
    location: e.location,
    link: e.htmlLink,
    calendar: "Personal",
  };
}
