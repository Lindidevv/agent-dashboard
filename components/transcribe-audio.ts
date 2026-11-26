"use client";

import { useEffect, useRef, useState } from "react";
import { audioFilename, useRecorder } from "./use-recorder";

export async function transcribeRecording(audio: Blob, mode: "say" | "reply" = "say"): Promise<string> {
  const form = new FormData();
  form.append("audio", audio, audioFilename(audio));
  if (mode === "say") form.append("mode", mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 95_000);
  try {
    const response = await fetch("/api/transcribe", { method: "POST", body: form, signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Transcription didn't finish. Try the recording again.");
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) throw new Error("No clear speech was detected. Try another recording or type your note.");
    return text;
  } catch (err) {
    if (controller.signal.aborted) throw new Error("Transcription timed out. Try the recording again.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// React state drives the buttons; this lock handles clicks and capture events that arrive
// in the same render while that state is still queued.
export function createDictationGate() {
  let uploading = false;
  return {
    canToggleMic: () => !uploading,
    beginTranscription(captureActive: boolean) {
      if (captureActive || uploading) return false;
      uploading = true;
      return true;
    },
    endTranscription() { uploading = false; },
  };
}

export function useDictation(onTranscript: (text: string) => void, options: {
  disabled?: boolean; mode?: "say" | "reply"; readyText?: string;
} = {}) {
  const [transcribing, setTranscribing] = useState(false);
  const [unheard, setUnheard] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [gate] = useState(createDictationGate);
  const mounted = useRef(false);
  const latest = useRef(onTranscript);
  useEffect(() => { latest.current = onTranscript; }, [onTranscript]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const mic = useRecorder(hear);
  async function hear(audio: Blob) {
    if (!gate.beginTranscription(mic.isActive())) return;
    setReady(false);
    setError("");
    setUnheard(null);
    setTranscribing(true);
    try {
      const text = await transcribeRecording(audio, options.mode);
      if (!mounted.current) return;
      latest.current(text);
      setReady(true);
    } catch (err) {
      if (!mounted.current) return;
      setUnheard(audio);
      setError(err instanceof Error ? err.message : "Transcription didn't finish.");
    } finally {
      gate.endTranscription();
      if (mounted.current) setTranscribing(false);
    }
  }
  function toggle() {
    if (options.disabled || !gate.canToggleMic()) return;
    setReady(false);
    void mic.toggle();
  }
  function retry() {
    if (!options.disabled && unheard) void hear(unheard);
  }
  const busy = mic.starting || mic.recording || transcribing;
  const status = mic.starting ? "Opening microphone." : mic.recording ? "Recording. Tap stop when finished."
    : transcribing ? "Transcribing recording." : ready ? options.readyText ?? "Transcript ready." : "";
  return {
    mic, toggle, retry, hasRetry: unheard !== null, busy, transcribing, status, error: error || mic.error,
    isBusy: () => mic.isActive() || !gate.canToggleMic(),
  };
}
