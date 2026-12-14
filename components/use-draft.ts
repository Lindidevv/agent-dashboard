"use client";
import { useEffect, useState } from "react";

// Session storage survives reloads within the tab. Never persist recorded audio.
export function useDraft(key?: string) {
  const [text, setText] = useState("");
  const [ready, setReady] = useState<string>();
  useEffect(() => {
    if (!key) return;
    try {
      setText(sessionStorage.getItem(key) ?? "");
    } catch {
      setText("");
    }
    setReady(key);
  }, [key]);
  useEffect(() => {
    if (!key || key !== ready) return;
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch {}
  }, [key, text, ready]);
  return [text, setText] as const;
}
