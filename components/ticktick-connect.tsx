"use client";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Panel } from "./kit";
async function post<T>(url: string, body: unknown, method = "POST"): Promise<T> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(out?.error ?? `error ${res.status}`);
  return out as T;
}

const field = "rounded-[12px] border border-line bg-black/30 px-3 py-2 text-[15px] outline-none focus:border-line-hi";

export function TickTickConnect({ error, callback }: { error?: string; callback: string }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(error ?? "");

  async function go() {
    setBusy(true);
    setMsg("");
    try {
      const { url } = await post<{ url: string }>("/api/ticktick/connect", { clientId: id, clientSecret: secret });
      window.location.href = url;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Panel className="p-5 text-sm leading-relaxed text-muted">
      <p className="text-text">Connect TickTick</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          Open{" "}
          <a
            href="https://developer.ticktick.com/manage"
            target="_blank"
            rel="noreferrer"
            className="text-codex underline-offset-2 hover:underline"
          >
            developer.ticktick.com/manage
          </a>{" "}
          → <span className="text-text">+ App Name</span>, call it anything.
        </li>
        <li>
          Set its OAuth redirect URL to{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[12px] break-all text-text">{callback}</code>
        </li>
        <li>Paste the Client ID and Client Secret here.</li>
      </ol>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder="Client ID"
          aria-label="Client ID"
          autoComplete="off"
          className={`${field} min-w-0 flex-1`}
        />
        <input
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder="Client Secret"
          aria-label="Client Secret"
          type="password"
          autoComplete="off"
          className={`${field} min-w-0 flex-1`}
        />
        <button
          onClick={go}
          disabled={busy || !id.trim() || !secret.trim()}
          className="flex items-center justify-center gap-2 h-10 rounded-[12px] bg-text px-5 font-medium text-bg disabled:opacity-40"
        >
          {busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Connect
        </button>
      </div>
      {msg && <p className="mt-3 text-bad">{msg}</p>}
    </Panel>
  );
}
