"use client";

import { useEffect, useRef, useState } from "react";

// iOS Safari records mp4/aac, Chrome/Android webm/opus — Whisper takes both.
function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

export const audioFilename = (blob: Blob) => (/\b(mp4|m4a)\b/i.test(blob.type) ? "note.mp4" : "note.webm");

type WakeLock = { release(): Promise<void> };
type Recording = {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: ReturnType<typeof setInterval>;
  lock?: WakeLock;
};

function release(capture: Recording) {
  if (capture.timer) clearInterval(capture.timer);
  if (capture.recorder) {
    const rec = capture.recorder;
    rec.ondataavailable = rec.onstop = rec.onerror = null;
    if (rec.state !== "inactive") try { rec.stop(); } catch { /* already stopped by the device */ }
  }
  capture.stream?.getTracks().forEach((track) => track.stop());
  void capture.lock?.release().catch(() => {});
}

// Tap to start, tap again to stop. Do not wait on the optional wake lock: a phone needs
// Stop as soon as audio capture starts, even if the lock is denied or slow to arrive.
export function useRecorder(onDone: (audio: Blob) => void) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const active = useRef<Recording | null>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);

  useEffect(() => () => {
    const capture = active.current;
    active.current = null;
    if (capture) release(capture);
  }, []);

  async function toggle() {
    const previous = active.current;
    if (previous) {
      const rec = previous.recorder;
      if (rec && rec.state !== "inactive") rec.stop();
      return;
    }
    setError("");
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Audio recording isn't available here. Type your note instead.");
      return;
    }
    const capture: Recording = {};
    active.current = capture;
    setStarting(true);
    const finish = (message?: string) => {
      if (active.current !== capture) return false;
      active.current = null;
      release(capture);
      setStarting(false);
      setRecording(false);
      if (message) setError(message);
      return true;
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      capture.stream = stream;
      if (active.current !== capture) {
        release(capture);
        return;
      }
      const mime = pickMime();
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 48_000 });
      capture.recorder = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      rec.onstop = () => {
        const blob = new Blob(chunks, { type: rec.mimeType || mime || chunks[0]?.type || "audio/webm" });
        if (finish(blob.size ? undefined : "The microphone didn't capture any audio. Try recording again.") && blob.size) onDoneRef.current(blob);
      };
      rec.onerror = () => finish("Recording was interrupted. Try recording again.");
      rec.start(1000);
      const started = Date.now();
      setSeconds(0);
      capture.timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
      setRecording(true);
      setStarting(false);
      void Promise.resolve().then(() => active.current === capture ? navigator.wakeLock?.request("screen") : undefined).then((lock) => {
        if (!lock) return;
        if (active.current === capture) capture.lock = lock;
        else void lock.release().catch(() => {});
      }).catch(() => {}); // Wake Lock doesn't determine whether the recording works.
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      finish(name === "NotAllowedError" ? "Microphone access was denied. Allow it for this site, or type instead."
        : name === "NotFoundError" || name === "NotReadableError" ? "The microphone isn't available. Check your audio device, or type instead."
          : "Couldn't start recording here. Try again or type your note.");
    }
  }

  return { recording, starting, seconds, error, toggle, isActive: () => active.current !== null };
}
