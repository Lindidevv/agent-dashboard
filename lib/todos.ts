import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { withLock } from "./file-lock";
import { dataDir, userTz } from "./tenant";

// Dashboard tasks (v5, Lind's pick: tasks live here, not in TickTick). One file, data/todos.json,
// written only by the web app (the runner just reads it for reminders). TickTick's open tasks are
// imported once each (by their TickTick id) so they can be ticked here too; ticking one also
// completes it in TickTick.

export type Priority = 0 | 1 | 2 | 3; // none, low, medium, high
export type Effort = "deep" | "light";
export type Subtask = { id: string; title: string; done: boolean };
export type Todo = {
  id: string;
  title: string;
  notes?: string;
  goalId?: string;
  priority: Priority;
  estimateMin: number;
  effort?: Effort; // 2026-12-07: deep = needs a long focused block; light = fits a gap. Unset → effortOf()
  day: string; // the day it's on (carried forward while open)
  due?: string; // deadline: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" local time
  subtasks: Subtask[];
  done: boolean;
  doneAt?: string;
  createdAt: string;
  updatedAt: string;
  source: "dashboard" | "ticktick" | "assistant" | "email" | "journal" | "mentor" | "memory";
  link?: string; // where it came from (the email, …)
  emailThread?: string; // account-scoped thread identity used only for email task deduplication
  emailOrigin?: { titleKey: string; receivedAt: string; due?: string; sender?: string }; // last source message, last automated deadline, who asked
  ticktick?: { id: string; projectId: string; pending?: boolean }; // pending: completing it in TickTick failed, retry
};

const file = () => path.join(dataDir(), "todos.json");
const newId = () => `t-${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

function clean(t: Partial<Todo> | null | undefined): Todo | null {
  if (!t?.id || !t.title || !DAY.test(t.day ?? "")) return null;
  const pr = Number(t.priority);
  return {
    id: String(t.id),
    title: String(t.title).slice(0, 200),
    notes: t.notes ? String(t.notes).slice(0, 24000) : undefined,
    goalId: t.goalId || undefined,
    priority: ([0, 1, 2, 3].includes(pr) ? pr : 0) as Priority,
    estimateMin: Math.max(5, Math.min(480, Number(t.estimateMin) || 30)),
    effort: t.effort === "deep" || t.effort === "light" ? t.effort : undefined,
    day: t.day!,
    due: DUE.test(t.due ?? "") ? t.due : undefined,
    subtasks: Array.isArray(t.subtasks) ? t.subtasks.filter((s) => s?.id && s?.title).map((s) => ({ id: String(s.id), title: String(s.title).slice(0, 160), done: !!s.done })).slice(0, 20) : [],
    done: !!t.done,
    doneAt: t.doneAt || undefined,
    createdAt: t.createdAt ?? new Date().toISOString(),
    updatedAt: t.updatedAt ?? new Date().toISOString(),
    source: (["ticktick", "assistant", "email", "journal", "mentor", "memory"] as const).includes(t.source as "email") ? (t.source as Todo["source"]) : "dashboard",
    link: typeof t.link === "string" && /^(https?:\/\/|\/[a-z])/.test(t.link) ? t.link : undefined, // a web address, or a page in this app
    emailThread: t.source === "email" && typeof t.emailThread === "string" ? t.emailThread : undefined,
    emailOrigin: t.source === "email" && typeof t.emailOrigin?.titleKey === "string" && Number.isFinite(Date.parse(t.emailOrigin.receivedAt))
      ? { titleKey: t.emailOrigin.titleKey, receivedAt: t.emailOrigin.receivedAt, due: DUE.test(t.emailOrigin.due ?? "") ? t.emailOrigin.due : undefined, sender: typeof t.emailOrigin.sender === "string" ? t.emailOrigin.sender : undefined }
      : undefined,
    ticktick: t.ticktick?.id ? { id: String(t.ticktick.id), projectId: String(t.ticktick.projectId ?? ""), pending: t.ticktick.pending ? true : undefined } : undefined,
  };
}

export function listTodos(): Todo[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8"));
    return (Array.isArray(raw) ? raw : []).map(clean).filter((t): t is Todo => !!t);
  } catch {
    return [];
  }
}

function writeTodos(all: Todo[]) {
  fs.mkdirSync(dataDir(), { recursive: true });
  // Finished tasks older than 60 days drop off; the plans keep the history.
  const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const kept = all.filter((t) => !t.done || (t.doneAt ?? t.updatedAt) > cutoff);
  fs.writeFileSync(`${file()}.${process.pid}.tmp`, JSON.stringify(kept, null, 2));
  fs.renameSync(`${file()}.${process.pid}.tmp`, file());
}

export type TodoInput = Partial<Pick<Todo, "title" | "notes" | "goalId" | "priority" | "estimateMin" | "effort" | "day" | "due" | "source" | "link">> & { subtasks?: string[] };

function addTodoUnlocked(input: TodoInput & { title: string; day: string }): Todo {
  const at = new Date().toISOString();
  const t = clean({
    ...input,
    id: newId(),
    subtasks: (input.subtasks ?? []).filter(Boolean).map((title) => ({ id: newId(), title, done: false })),
    done: false,
    createdAt: at,
    updatedAt: at,
  });
  if (!t) throw new Error("A task needs a title and a day.");
  writeTodos([...listTodos(), t]);
  return t;
}

export type TodoPatch = Partial<Pick<Todo, "title" | "notes" | "goalId" | "priority" | "estimateMin" | "effort" | "day" | "due" | "done">> & {
  addSubtask?: string;
  toggleSubtask?: string;
  removeSubtask?: string;
};

function updateTodoUnlocked(id: string, p: TodoPatch): Todo | null {
  const all = listTodos();
  const i = all.findIndex((t) => t.id === id);
  if (i < 0) return null;
  const t = { ...all[i] };
  for (const k of ["title", "notes", "goalId", "priority", "estimateMin", "effort", "day", "due"] as const) if (k in p) (t as Record<string, unknown>)[k] = p[k] === "" ? undefined : p[k];
  if (p.addSubtask?.trim()) t.subtasks = [...t.subtasks, { id: newId(), title: p.addSubtask.trim(), done: false }];
  if (p.toggleSubtask) t.subtasks = t.subtasks.map((s) => (s.id === p.toggleSubtask ? { ...s, done: !s.done } : s));
  if (p.removeSubtask) t.subtasks = t.subtasks.filter((s) => s.id !== p.removeSubtask);
  if (typeof p.done === "boolean" && p.done !== t.done) {
    t.done = p.done;
    t.doneAt = p.done ? new Date().toISOString() : undefined;
  }
  t.updatedAt = new Date().toISOString();
  const c = clean(t);
  if (!c) return null;
  all[i] = c;
  writeTodos(all);
  return c;
}

function removeTodoUnlocked(id: string): boolean {
  const all = listTodos();
  const next = all.filter((t) => t.id !== id);
  if (next.length === all.length) return false;
  const removed = all.find((t) => t.id === id)!;
  const queue = deletedTaskLinks();
  queue.push({ taskId: id, link: removed.ticktick });
  writeDeletedTasks(queue);
  writeTodos(next);
  return true;
}

function setTickTickPendingUnlocked(id: string, pending: boolean) {
  const all = listTodos();
  const t = all.find((x) => x.id === id);
  if (!t?.ticktick) return;
  t.ticktick.pending = pending || undefined;
  writeTodos(all);
}

// Every TickTick id ever imported, kept apart from the tasks: a task deleted (or pruned) here must
// not come back on the next import.
const importedFile = () => path.join(dataDir(), "todos-imported.json");
function readImported(): Set<string> {
  try {
    const v = JSON.parse(fs.readFileSync(importedFile(), "utf8"));
    return new Set(Array.isArray(v) ? v.map(String) : []);
  } catch {
    return new Set();
  }
}

// TickTick's open tasks, imported once each. A task already imported keeps its local edits.
function importTickTickUnlocked(tasks: { id: string; projectId: string; title: string; content?: string; due?: string; allDay: boolean; priority: number }[], today: string, tz: string): number {
  const all = listTodos();
  const known = readImported();
  for (const t of all) if (t.ticktick?.id) known.add(t.ticktick.id);
  const at = new Date().toISOString();
  const local = (iso: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  let n = 0;
  for (const x of tasks) {
    // The sync loop recovers managed copies using this marker. Importing one as an unrelated
    // TickTick task before recovery would duplicate local work after a lost create response.
    if (known.has(x.id) || /(?:^|\n)Dashboard task: t-[a-z\d-]+(?:\r?\n|$)/i.test(x.content ?? "")) continue;
    const d = x.due ? (DAY.test(x.due) ? { day: x.due, time: "" } : local(x.due)) : null;
    const t = clean({
      id: newId(),
      title: x.title?.trim(),
      notes: x.content,
      priority: (x.priority >= 5 ? 3 : x.priority >= 3 ? 2 : x.priority >= 1 ? 1 : 0) as Priority,
      estimateMin: 30,
      day: d && d.day > today ? d.day : today,
      due: d ? (x.allDay || !d.time ? d.day : `${d.day}T${d.time}`) : undefined,
      subtasks: [],
      done: false,
      createdAt: at,
      updatedAt: at,
      source: "ticktick",
      ticktick: { id: x.id, projectId: x.projectId },
    });
    if (t) {
      known.add(x.id);
      all.push(t);
      n++;
    }
  }
  if (n) {
    writeTodos(all);
    fs.writeFileSync(`${importedFile()}.${process.pid}.tmp`, JSON.stringify([...known].slice(-5000)));
    fs.renameSync(`${importedFile()}.${process.pid}.tmp`, importedFile());
  }
  return n;
}

// A dismissed/deleted email task does not reappear. Deterministic IDs also prevent duplication if
// the task write succeeded but the import-ledger write was interrupted.
type EmailTask = { id: string; needsAction: boolean; title?: string; due?: string; estimateMin?: number; priority?: Priority; link?: string; from?: string; sender?: string; thread?: string; receivedAt?: string };

// Two task titles name the same piece of work: most of their words match, or every word of the
// shorter one (two or more) is in the longer one. "Inspect VPS journal" and "Inspect VPS journal for
// news repricing failure" are one job; "Sign the contract" and "Review the signed contract" are not.
const TITLE_STOP = new Set(["the", "a", "an", "and", "or", "to", "for", "of", "on", "in", "at", "with", "by", "from", "about", "dhe", "per", "për", "te", "të", "në", "ne", "me"]);
const titleWords = (s: string) => new Set((s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter((w) => w.length > 1 && !TITLE_STOP.has(w))
  .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w)));
export function similarTitle(a: string, b: string): boolean {
  const x = titleWords(a), y = titleWords(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  const small = Math.min(x.size, y.size);
  return shared / (x.size + y.size - shared) >= 0.6 || (small >= 2 && shared === small);
}
// Email is a light signal for tasks (2026-12-07): a few a day at most, the urgent ones first.
export const EMAIL_TASKS_PER_DAY = 3;
const emailHash = (value: string) => crypto.createHash("sha256").update(value).digest("hex").slice(0, 24);
const emailTitleKey = (title: string) => title.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
const mailActionKey = (thread: string | undefined, title: string) => thread && title ? JSON.stringify([thread, title]) : undefined;

function importEmailTasksUnlocked(actions: EmailTask[], today: string): number {
  const known = readImported();
  const all = listTodos();
  const ids = new Set(all.map((t) => t.id));
  const removedIds = new Set(deletedTaskLinks().map((t) => t.taskId));
  const byThread = new Map<string, Todo>(), byLink = new Map<string, Todo>();
  const index = (task: Todo) => {
    if (task.source !== "email") return;
    const title = task.emailOrigin?.titleKey ?? emailTitleKey(task.title);
    for (const [map, key] of [[byThread, mailActionKey(task.emailThread, title)], [byLink, mailActionKey(task.link, title)]] as const) {
      if (key && (!map.has(key) || !task.done)) map.set(key, task);
    }
  };
  for (const t of all) index(t);
  const at = new Date().toISOString();
  let added = 0, consumed = 0, changed = false;
  let room = EMAIL_TASKS_PER_DAY - all.filter((t) => t.source === "email" && localDay(t.createdAt) === localDay(at)).length;
  // The same person asking for the same thing again is the same task, whatever the thread: while it's
  // open, and for 3 days after it was finished.
  const recent = Date.parse(at) - 3 * 86_400_000;
  const sameRequest = (a: EmailTask) => a.sender && a.title
    ? all.find((t) => t.source === "email" && t.emailOrigin?.sender === a.sender && (!t.done || Date.parse(t.doneAt ?? t.updatedAt) >= recent) && similarTitle(t.title, a.title!))
    : undefined;
  for (const a of [...actions].sort((x, y) => (y.priority ?? 0) - (x.priority ?? 0))) {
    const key = `email:${a.id}`;
    if (!a.needsAction || !a.title || known.has(key)) continue;
    const id = `t-mail-${emailHash(a.id)}`;
    const title = emailTitleKey(a.title);
    const threadKey = mailActionKey(a.thread, title), linkKey = mailActionKey(a.link, title);
    const provenanceKey = threadKey ? `email-action:${emailHash(threadKey)}` : undefined;
    const prior = (threadKey ? byThread.get(threadKey) : undefined) ?? (linkKey ? byLink.get(linkKey) : undefined) ?? sameRequest(a);
    if (prior) {
      const source = prior.emailOrigin;
      if (!prior.done && source && a.receivedAt && Date.parse(a.receivedAt) > Date.parse(source.receivedAt)) {
        // Enrich only an unchanged, auto-managed deadline. Never overwrite a manual/TickTick
        // deadline, and never move the day the user scheduled. An omitted deadline is not a removal.
        if (a.due && DUE.test(a.due) && prior.due === source.due && prior.due !== a.due) {
          prior.due = a.due;
          source.due = a.due;
          prior.updatedAt = at;
        }
        source.receivedAt = a.receivedAt;
        changed = true;
      }
    } else if (room > 0 && !ids.has(id) && !removedIds.has(id) && (!provenanceKey || !known.has(provenanceKey))) {
      const task = clean({ id, title: a.title, notes: a.from ? `From ${a.from}` : undefined, priority: a.priority ?? 1, estimateMin: a.estimateMin ?? 15, day: a.due && a.due.slice(0, 10) > today ? a.due.slice(0, 10) : today, due: a.due, subtasks: [], done: false, createdAt: at, updatedAt: at, source: "email", link: a.link, emailThread: a.thread, emailOrigin: a.receivedAt ? { titleKey: title, receivedAt: a.receivedAt, due: a.due, sender: a.sender } : undefined });
      if (!task) continue;
      all.push(task);
      ids.add(id);
      index(task);
      added++;
      room--;
    }
    known.add(key);
    if (provenanceKey) known.add(provenanceKey);
    consumed++;
  }
  if (added || changed) writeTodos(all);
  if (consumed) {
    fs.writeFileSync(`${importedFile()}.${process.pid}.tmp`, JSON.stringify([...known].slice(-5000)));
    fs.renameSync(`${importedFile()}.${process.pid}.tmp`, importedFile());
  }
  return added;
}

const dueDay = (t: Todo) => t.due?.slice(0, 10);
const localDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: userTz() }).format(new Date(iso));

// Today's list: overdue (open, from an earlier day or past its deadline), today, done today, and what's
// on later days.
export function todosFor(day: string, all = listTodos()) {
  const open = all.filter((t) => !t.done);
  const rank = (a: Todo, z: Todo) => z.priority - a.priority || (a.due ?? "9999").localeCompare(z.due ?? "9999") || a.createdAt.localeCompare(z.createdAt);
  return {
    overdue: open.filter((t) => t.day < day || (dueDay(t) ?? "9999") < day).sort(rank),
    today: open.filter((t) => t.day === day && !((dueDay(t) ?? "9999") < day)).sort(rank),
    done: all.filter((t) => t.done && t.doneAt && localDay(t.doneAt) === day).sort((a, z) => (z.doneAt ?? "").localeCompare(a.doneAt ?? "")),
    later: open.filter((t) => t.day > day).sort((a, z) => a.day.localeCompare(z.day) || rank(a, z)),
  };
}

export function agendaTasks<T extends { day: string; due?: string }>(day: string, groups: { today: T[]; overdue: T[]; later?: T[] }): T[] {
  return [
    ...groups.overdue.filter((t) => t.day === day || t.due?.slice(0, 10) === day),
    ...groups.today,
    ...(groups.later ?? []).filter((t) => t.due?.slice(0, 10) === day),
  ];
}

// Share of a task done: subtasks count when there are any.
export const todoPercent = (t: Todo) => (t.done ? 100 : t.subtasks.length ? Math.round((100 * t.subtasks.filter((s) => s.done).length) / t.subtasks.length) : 0);
// How much focus a task needs (2026-12-07): what was said or judged when it was made, else its size —
// an hour or more, or three or more steps, is deep work; the rest fits a gap.
export const effortOf = (t: Pick<Todo, "effort" | "estimateMin" | "subtasks">): Effort =>
  t.effort ?? (t.estimateMin >= 60 || (t.subtasks?.length ?? 0) >= 3 ? "deep" : "light");

export const remainingMin =(t: Todo) => (t.done ? 0 : Math.round((t.estimateMin * (100 - todoPercent(t))) / 100));

export function addTodo(input: TodoInput & { title: string; day: string }): Todo {
  return withLock("todos", () => addTodoUnlocked(input));
}

export function updateTodo(id: string, p: TodoPatch): Todo | null {
  return withLock("todos", () => updateTodoUnlocked(id, p));
}

export function removeTodo(id: string): boolean {
  return withLock("todos", () => removeTodoUnlocked(id));
}

export function setTickTickPending(id: string, pending: boolean) {
  return withLock("todos", () => setTickTickPendingUnlocked(id, pending));
}

export function importTickTick(tasks: { id: string; projectId: string; title: string; content?: string; due?: string; allDay: boolean; priority: number }[], today: string, tz: string): number {
  return withLock("todos", () => importTickTickUnlocked(tasks, today, tz));
}

export function importEmailTasks(actions: EmailTask[], today: string): number {
  return withLock("todos", () => importEmailTasksUnlocked(actions, today));
}

// Autopilot's evening rollover and its undo: set each task's day (and deadline) in one locked write.
export function setTodoDays(changes: { id: string; day: string; due?: string }[]) {
  withLock("todos", () => {
    const all = listTodos();
    const by = new Map(changes.map((c) => [c.id, c]));
    const at = new Date().toISOString();
    for (const t of all) {
      const c = by.get(t.id);
      if (!c || !DAY.test(c.day)) continue;
      t.day = c.day;
      t.due = c.due;
      t.updatedAt = at;
    }
    writeTodos(all);
  });
}

// Autopilot's evening rollover in one locked step: pick the open tasks on or before `day`, remember
// their days for Undo, move them to `tomorrow`.
export function rolloverOpen(day: string, tomorrow: string): { id: string; title: string; day: string; due?: string }[] {
  return withLock("todos", () => {
    const all = listTodos();
    const moved: { id: string; title: string; day: string; due?: string }[] = [];
    const at = new Date().toISOString();
    for (const t of all) {
      if (t.done || t.day > day) continue;
      moved.push({ id: t.id, title: t.title, day: t.day, due: t.due });
      t.day = tomorrow;
      t.updatedAt = at;
    }
    if (moved.length) writeTodos(all);
    return moved;
  });
}

// A network sync must not overwrite edits made while its request was in flight. Linking is safe even
// then: the next pass sends the newer local edits through the same remote task, without duplicates.
export function applyTaskSync(id: string, expectedUpdatedAt: string, link: NonNullable<Todo["ticktick"]>, patch?: Partial<Todo>): boolean {
  return withLock("todos", () => {
    const all = listTodos();
    const todo = all.find((t) => t.id === id);
    if (!todo) return false;
    if (todo.ticktick && todo.ticktick.id !== link.id) throw new Error("Task was linked elsewhere during sync");
    const unchanged = todo.updatedAt === expectedUpdatedAt;
    if (unchanged && patch) {
      Object.assign(todo, patch, { updatedAt: new Date().toISOString() });
    }
    todo.ticktick = link;
    writeTodos(all);
    return unchanged;
  });
}

// Durable deletion queue: Undo/Delete removes the exported task too, including a create request
// that succeeded remotely just before the local task was deleted. Completion is never inferred.
type DeletedTask = { taskId: string; link?: Todo["ticktick"] };
const deletedFile = () => path.join(dataDir(), "task-sync-deleted.json");
export function deletedTaskLinks(): DeletedTask[] {
  try { return JSON.parse(fs.readFileSync(deletedFile(), "utf8")); } catch { return []; }
}
function writeDeletedTasks(tasks: DeletedTask[]) {
  fs.writeFileSync(`${deletedFile()}.tmp`, JSON.stringify(tasks));
  fs.renameSync(`${deletedFile()}.tmp`, deletedFile());
}
export function acknowledgeTaskDeletion(taskId: string) {
  withLock("todos", () => writeDeletedTasks(deletedTaskLinks().filter((t) => t.taskId !== taskId)));
}

// Apply one reviewed list atomically within the task store. Do not change an existing task's
// deadline, estimate or status. Adopts matching open overdue tasks onto `day` without duplicating.
// The caller uses the returned IDs for every scheduled session.
export function ensureDayTodos(day: string, items: { key: string; title: string; minutes: number; quote: string; notes?: string; priority?: Priority; deadline?: string; goalId?: string | null }[], keyOf: (s: string) => string) {
  return withLock("todos", () => {
    const all = listTodos();
    const stripLead = (k: string) => k.replace(/^work on\s+/i, "").trim();
    // Prefer an exact today task over an earlier overdue task when keys collide.
    const found = new Map<string, Todo>();
    const ordered = all
      .filter((x) => !x.done && x.day <= day)
      .sort((a, b) => (a.day === day ? -1 : b.day === day ? 1 : b.day.localeCompare(a.day)));
    for (const x of ordered) {
      const k = keyOf(x.title);
      if (!found.has(k)) found.set(k, x);
    }
    const at = new Date().toISOString();
    let added = 0;
    let touched = false;
    const tasks = items.map((i) => {
      const altKey = stripLead(i.key);
      const prior = found.get(i.key) ?? (altKey && altKey !== i.key ? found.get(altKey) : undefined);
      if (prior) {
        if (prior.day < day) {
          prior.day = day;
          prior.updatedAt = at;
          touched = true;
        }
        if (i.goalId !== undefined) {
          const nextGoalId = i.goalId ?? undefined;
          if (prior.goalId !== nextGoalId) {
            prior.goalId = nextGoalId;
            prior.updatedAt = at;
            touched = true;
          }
        }
        return prior;
      }
      const todo = clean({ id: newId(), title: i.title, day, goalId: i.goalId ?? undefined, notes: i.notes ? `${i.notes}\n\nFrom your plan: ${i.quote.replace(/^~\s*/, "")}` : i.quote.replace(/^~\s*/, ""), priority: i.priority, estimateMin: i.minutes, due: i.deadline ? `${day}T${i.deadline}` : undefined, createdAt: at, updatedAt: at, source: "assistant" })!;
      all.push(todo);
      found.set(i.key, todo);
      added++;
      return todo;
    });
    if (added || touched) writeTodos(all);
    return { tasks, added };
  });
}
