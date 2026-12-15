"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
export function Reflection({ day, initial }: { day: string; initial: string }) {
  const [text, setText] = useState(initial),
    [saved, setSaved] = useState(initial),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const router = useRouter();
  return (
    <form
      className="mt-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMessage("");
        try {
          const r = await fetch("/api/reckoning", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ day, answer: text }),
          });
          if (!r.ok) throw Error();
          setSaved(text.trim());
          setMessage("Reflection saved");
          router.refresh();
        } catch {
          setMessage("Couldn’t save. Your text is still here. Try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="text-lg font-medium" htmlFor="note">
        What helped, or what would you change?
      </label>
      <textarea
        id="note"
        className="mt-3 block w-full rounded-2xl border border-line-hi bg-panel p-4"
        rows={4}
        maxLength={4000}
        value={text}
        disabled={busy}
        onChange={(e) => {
          setText(e.target.value);
          setMessage("");
        }}
        placeholder="One sentence is plenty."
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button className="dawn-action" disabled={busy || !text.trim() || saved === text.trim()}>
          {busy ? "Saving…" : saved ? "Update reflection" : "Save reflection"}
        </button>
        <span role="status" className="text-sm text-muted">
          {message}
        </span>
      </div>
    </form>
  );
}
