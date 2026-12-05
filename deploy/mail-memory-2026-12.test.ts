import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Scope 2026-12-05, mail / reminders / memory: the sorter's backlog drains, IMAP mail has words to
// judge, a hung lease is taken over, and memory sees an edited note at once.

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mail-memory-"));
process.env.MEMORY_VAULT_DIR = path.join(process.env.DATA_DIR, "vault");
process.env.DASHBOARD_TZ = "UTC";
process.env.GROQ_API_KEY = "test";
process.env.MEMORY_STAMP_MS = "0";

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
});

test("mail the sorter puts in a made-up pile is filed as FYI (a guess), not left unsorted forever", async () => {
  const dir = path.join(process.env.DATA_DIR!, "mail");
  fs.mkdirSync(dir, { recursive: true });
  const mail = { id: "m1", threadId: "t1", from: "Ana", fromEmail: "ana@example.com", subject: "Hello", snippet: "hi", at: new Date().toISOString(), unread: true, attachments: [] };
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: [mail] }));
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ n: 0, pile: "urgent-ish", why: "x" }] }) } }] }))) as typeof fetch;
  const { sortMail, readPiles } = await import("../lib/gmail");
  const r = await sortMail();
  globalThis.fetch = realFetch;
  assert.equal(r.sorted, 1);
  assert.equal(r.left, 0);
  assert.equal(readPiles().m1?.pile, "fyi");
  assert.match(readPiles().m1?.why ?? "", /guess/);
});

test("IMAP preview: base64, quoted-printable and HTML parts become plain words", async () => {
  const { imapPreview } = await import("../lib/mail-sources");
  const b64 = Buffer.from("Can you send the invoice by Friday?").toString("base64");
  assert.equal(imapPreview({ type: "text/plain", encoding: "base64" }, new Map([["1", Buffer.from(b64.slice(0, b64.length - 2))]])).startsWith("Can you send the invoice"), true);
  const qp = Buffer.from("Faleminderit p=C3=ABr ftes=C3=ABn=\r\n, shihemi");
  assert.equal(imapPreview({ type: "text/plain", encoding: "quoted-printable", parameters: { charset: "utf-8" } }, new Map([["1", qp]])), "Faleminderit për ftesën, shihemi");
  const alt = { type: "multipart/mixed", childNodes: [{ type: "multipart/alternative", childNodes: [{ type: "text/plain", encoding: "7bit" }, { type: "text/html" }] }, { type: "application/pdf" }] };
  assert.equal(imapPreview(alt, new Map([["1.1", Buffer.from("Please review the draft")]])), "Please review the draft");
  const html = { type: "multipart/alternative", childNodes: [{ type: "text/html", encoding: "7bit" }] };
  assert.equal(imapPreview(html, new Map([["1", Buffer.from("<style>p{}</style><p>Meeting&nbsp;moved</p>")]])), "Meeting moved");
  assert.equal(imapPreview(undefined, undefined), "");
});

test("a lease held past its time limit is taken over even though its process is alive", async () => {
  const { tryFileLease } = await import("../lib/async-file-lease");
  const first = tryFileLease("t-lease");
  assert.ok(first);
  assert.equal(tryFileLease("t-lease", { ttlMs: 60_000 }), null, "fresh lease is respected");
  const lock = path.join(process.env.DATA_DIR!, "t-lease.lock");
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lock, old, old);
  const second = tryFileLease("t-lease", { ttlMs: 60_000 });
  assert.ok(second, "stale lease taken over");
  first!(); // the old holder's release must not drop the new owner's lease
  assert.equal(tryFileLease("t-lease"), null);
  second!();
});

test("memory sees an edited note at once (a folder's mtime doesn't move on edit)", async () => {
  const { notesDir, recallMemory } = await import("../lib/memory");
  fs.mkdirSync(notesDir(), { recursive: true });
  const f = path.join(notesDir(), "trip.md");
  fs.writeFileSync(f, "---\nname: trip\n---\nThe flight to Zurich leaves on Tuesday.");
  assert.ok((await recallMemory("Zurich flight")).some((h) => /Zurich/.test(h.text)));
  fs.writeFileSync(f, "---\nname: trip\n---\nThe flight to Lisbon leaves on Thursday.");
  const later = new Date(Date.now() + 5_000);
  fs.utimesSync(f, later, later);
  assert.ok((await recallMemory("Lisbon flight")).some((h) => /Lisbon/.test(h.text)));
});

test("spam isn't indexed into memory", async () => {
  const dir = path.join(process.env.DATA_DIR!, "mail");
  const spam = { id: "s1", threadId: "s1", from: "Prize", fromEmail: "x@spam.test", subject: "You won a quokka lottery", snippet: "claim the quokka prize", at: new Date().toISOString(), unread: true, attachments: [] };
  fs.writeFileSync(path.join(dir, "messages.json"), JSON.stringify({ messages: [spam] }));
  fs.writeFileSync(path.join(dir, "piles.json"), JSON.stringify({ s1: { pile: "spam", why: "x", at: new Date().toISOString() } }));
  const { recallMemory } = await import("../lib/memory");
  assert.ok(!(await recallMemory("quokka lottery prize")).some((h) => /quokka/i.test(h.text)));
});
