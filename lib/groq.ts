import { groqKey, groqModel, repoShort, type RepoKey, type TaskAgent } from "./config";
import type { TranscriptSegment } from "./video-transcript";
import { anyJSON, providerOrder } from "./llm";
import { isOwner } from "./tenant";
import { apiKey } from "./user-keys";

// Groq free tier: Whisper for speech-to-text, gpt-oss for turning a ramble into a ticket.
// https://console.groq.com/docs/speech-to-text — OpenAI-compatible endpoints.

export type Transcription = { text: string; language: string; segments: TranscriptSegment[] };
type TranscriptionOptions = { prompt?: string; accurate?: boolean; signal?: AbortSignal };

// Whisper sometimes supplies video outros even with reassuring confidence scores. Don't mistake
// ordinary short phrases ("thank you", "bye") for those templates when the audio supports them.
type Segment = { text?: string; start?: number; end?: number; no_speech_prob?: number; avg_logprob?: number; compression_ratio?: number };
const OUTRO = /^(thank you( (so much|very much))? for watching|thanks for watching|subtitles? (by|from)( .*)?|please subscribe|like and subscribe)[.!\s]*$/i;
const keep = (s: Segment) => {
  const t = typeof s?.text === "string" ? s.text.trim() : "";
  if (!t || OUTRO.test(t) || !/[\p{L}\p{N}]/u.test(t)) return false;
  if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.7) return false;
  if ((s.avg_logprob ?? 0) < -1.2 || (s.compression_ratio ?? 0) > 2.6) return false;
  return true;
};

export function keepSegments(segments: Segment[] | undefined, text: string): string {
  if (!Array.isArray(segments) || !segments.length) {
    const trimmed = text.trim();
    return OUTRO.test(trimmed) ? "" : trimmed;
  }
  return segments.filter(keep).map((s) => String(s.text).trim()).join(" ").replace(/\s+/g, " ").trim();
}

// The same segments Whisper kept, with their cue times — what the video transcript nodes use.
export function timedSegments(segments: Segment[] | undefined): TranscriptSegment[] {
  if (!Array.isArray(segments)) return [];
  return segments
    .filter(keep)
    .map((s) => {
      const start = Number(s.start) || 0;
      const end = Math.max(start, Number(s.end) || 0);
      return { start, end, text: String(s.text).trim() };
    })
    .filter((s) => s.text);
}

export class TranscriptionUnavailable extends Error {
  constructor(readonly status: 408 | 502 | 503 | 504, message: string) { super(message); }
}

type SpeechProvider = { name: "groq" | "openai" | "gemini"; key: string };
class SpeechFailure extends Error {
  constructor(readonly kind: "retryable" | "permanent" | "invalid", readonly timedOut = false) { super(kind); }
}
const GEMINI_INLINE_BYTES = 14_000_000; // Base64 expansion must fit inside the provider's inline request limit.
const FORMATS: Record<string, string> = {
  webm: "audio/webm", mp4: "audio/m4a", m4a: "audio/m4a", wav: "audio/wav",
  mp3: "audio/mp3", mpeg: "audio/mpeg", mpga: "audio/mpeg", ogg: "audio/ogg", flac: "audio/flac",
};

function failure(status: number): SpeechFailure {
  const transient = status === 408 || status === 429 || status >= 500;
  return new SpeechFailure(transient ? "retryable" : "permanent", status === 408 || status === 504);
}

async function whisper(
  provider: SpeechProvider, audio: Blob, filename: string,
  opts: TranscriptionOptions, signal: AbortSignal,
): Promise<Transcription> {
  const groq = provider.name === "groq";
  const url = groq ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions";
  const model = groq ? (opts.accurate ? "whisper-large-v3" : "whisper-large-v3-turbo") : "whisper-1";
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  if (opts.prompt) form.append("prompt", opts.prompt.slice(0, 600));
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${provider.key}` }, body: form, signal });
  if (!res.ok) throw failure(res.status);
  const body = (await res.json().catch(() => null)) as { text?: unknown; language?: unknown; segments?: Segment[] } | null;
  if (typeof body?.text !== "string") throw new SpeechFailure("invalid");
  return { text: keepSegments(body.segments, body.text), language: typeof body.language === "string" ? body.language : "", segments: timedSegments(body.segments) };
}

async function geminiTranscribe(
  provider: SpeechProvider, audio: Blob, mime: string, prompt: string | undefined, signal: AbortSignal,
): Promise<Transcription> {
  const model = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
  const data = Buffer.from(await audio.arrayBuffer()).toString("base64");
  const ask = `Transcribe this recording word for word in the language spoken. Don't translate, summarise or add anything; leave out silence and noise. If there is no speech return an empty text string.${prompt ? ` Words that may appear: ${prompt.slice(0, 600)}` : ""}\nReturn JSON: {"text": string, "language": string (ISO 639-1)}.`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": provider.key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: ask }, { inline_data: { mime_type: mime, data } }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
    signal,
  });
  if (!res.ok) throw failure(res.status);
  const payload = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  const out = (() => { try { return JSON.parse(text) as { text?: unknown; language?: unknown }; } catch { return null; } })();
  if (typeof out?.text !== "string") throw new SpeechFailure("invalid");
  return { text: keepSegments(undefined, out.text), language: typeof out.language === "string" ? out.language : "", segments: [] };
}

const cancelled = () => new TranscriptionUnavailable(408, "The transcription was interrupted. Try the recording again.");

// Pick configured providers per tenant, and time-box a request rather than repeatedly waiting on
// a failing default. Personal vocabulary goes only to the primary provider; backups receive audio alone.
export async function transcribeDetailed(audio: Blob, filename: string, opts: TranscriptionOptions = {}): Promise<Transcription> {
  if (opts.signal?.aborted) throw cancelled();
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  const geminiMime = FORMATS[extension];
  const providers: SpeechProvider[] = [
    { name: "groq", key: apiKey("GROQ_API_KEY") },
    { name: "openai", key: apiKey("OPENAI_API_KEY") },
    { name: "gemini", key: audio.size <= GEMINI_INLINE_BYTES && geminiMime ? apiKey("GEMINI_API_KEY") : "" },
  ];
  const configured = providers.filter((p) => p.key);
  const active = process.env.TRANSCRIPTION_FALLBACK_PROVIDERS === "1" ? configured : configured.slice(0, 1);
  if (!active.length) throw new TranscriptionUnavailable(503,
    apiKey("GEMINI_API_KEY")
      ? "This recording cannot use the configured speech provider. Try a shorter recording or connect Groq or OpenAI."
      : "Transcription is not configured. Add a speech provider in Settings → AI keys.");
  const deadline = Date.now() + (opts.accurate ? 85_000 : 28_000);
  const candidates = active.length === 1 ? [active[0], active[0]] : active;
  const failures: SpeechFailure[] = [];
  for (const [i, provider] of candidates.entries()) {
    if (opts.signal?.aborted) throw cancelled();
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const timeout = AbortSignal.timeout(Math.max(1, Math.floor(remaining / (candidates.length - i))));
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const providerOpts = provider === candidates[0] ? opts : { ...opts, prompt: undefined };
    try {
      return await (provider.name === "gemini"
        ? geminiTranscribe(provider, audio, geminiMime!, providerOpts.prompt, signal)
        : whisper(provider, audio, filename, providerOpts, signal));
    } catch (e) {
      if (opts.signal?.aborted) throw cancelled();
      const err = e instanceof SpeechFailure ? e : new SpeechFailure("retryable", timeout.aborted);
      failures.push(err);
      // With only one configured provider, repeating an invalid request or malformed payload is pointless.
      if (active.length === 1 && err.kind !== "retryable") break;
      if (active.length === 1 && i < candidates.length - 1) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (failures.some((item) => item.timedOut)) throw new TranscriptionUnavailable(504, "Transcription took too long. Try the recording again.");
  if (failures.some((item) => item.kind === "retryable")) throw new TranscriptionUnavailable(503, "Transcription is temporarily unavailable. Try the recording again.");
  throw new TranscriptionUnavailable(502, "No speech provider could process this recording. Try again or record a shorter note.");
}

export async function transcribe(audio: Blob, filename: string): Promise<string> {
  return (await transcribeDetailed(audio, filename)).text;
}

// llama-3.3-70b was retired on Groq; qwen3.8 has its own daily quota.
const FALLBACK_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

// One JSON answer from the first model on the ladder that still has quota; null if all fail.
export async function groqJSON<T>(system: string, user: string, temperature = 0.2, options: { models?: string[]; maxTokens?: number; reasoningEffort?: "none" | "low" | "medium" | "high"; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Partial<T> | null> {
  // Everyone but the owner (and the owner without Groq) uses their own providers, their chosen one first.
  const ownGroq = isOwner() && !!apiKey("GROQ_API_KEY");
  if (!ownGroq) {
    if (!providerOrder().length) return null;
    return anyJSON<T>(system, user, { maxTokens: options.maxTokens, temperature, timeoutMs: Math.max(options.timeoutMs ?? 20_000, 40_000), signal: options.signal });
  }
  for (const model of [...new Set(options.models ?? [groqModel(), ...FALLBACK_MODELS])]) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${groqKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature,
        ...(options.maxTokens ? { max_completion_tokens: options.maxTokens } : {}),
        ...(options.reasoningEffort && (model.startsWith("openai/gpt-oss-") || model.startsWith("qwen/")) ? { reasoning_effort: model.startsWith("openai/gpt-oss-") && options.reasoningEffort === "none" ? "low" : options.reasoningEffort } : {}),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 20_000)]) : AbortSignal.timeout(options.timeoutMs ?? 20_000),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
    if (!res?.ok) continue;
    // An empty answer (a reasoning model that spent its tokens thinking) isn't an answer: next model.
    const content = body?.choices?.[0]?.message?.content;
    if (!content?.trim()) continue;
    try {
      return (JSON.parse(content) ?? {}) as Partial<T>;
    } catch {
      // malformed JSON — try the next model
    }
  }
  return null;
}

export type TaskDraft = { title: string; description: string; agent: TaskAgent; repo: RepoKey };

// `repos` = what the picker offers; the model may only choose among those.
export async function draftTask(
  text: string,
  defaults: { agent?: TaskAgent; repo?: RepoKey; repos: RepoKey[]; fallbackRepo: RepoKey },
): Promise<TaskDraft> {
  const shorts = defaults.repos.map(repoShort);
  const system = `You turn a dictated voice note into one Linear issue for a coding agent.
Return JSON: {"title": string, "description": string, "agent": "claude"|"codex"|"codex-cloud"|null, "repo": string|null}.
- title: imperative, under 80 chars.
- description: markdown. Restate exactly what to build or fix, with every concrete detail from the note (names, numbers, pages, behaviour). Add an "Acceptance" checklist. Do not invent requirements.
- Keep the note's language (Albanian stays Albanian, English stays English).
- agent: "codex-cloud" if the note asks for Codex cloud, "codex" if it asks for Codex, "claude" if it asks for Claude, else null.
- repo: one of ${JSON.stringify(shorts)} if the note names it (383 / the news site = "383lajme"), else null.`;
  // The Groq key is shared with other tools, so a model's daily quota can be gone. Each model has
  // its own quota — walk the ladder, and if every model fails, file the raw note rather than lose it.
  let parsed: Partial<{ title: string; description: string; agent: string | null; repo: string | null }> = {};
  for (const model of [...new Set([groqModel(), ...FALLBACK_MODELS])]) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${groqKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
    if (!res?.ok) continue;
    try {
      parsed = JSON.parse(body?.choices?.[0]?.message?.content ?? "{}") ?? {};
      break;
    } catch {
      // malformed JSON — try the next model
    }
  }
  const agents: TaskAgent[] = ["claude", "codex", "codex-cloud"];
  const agent = agents.includes(parsed?.agent as TaskAgent)
    ? (parsed?.agent as TaskAgent)
    : /\bcodex\b/i.test(text)
      ? "codex"
      : /\bclaude\b/i.test(text)
        ? "claude"
        : null;
  const repo = defaults.repos.find((r) => repoShort(r) === parsed?.repo) ?? null;
  return {
    title: (parsed?.title || text.slice(0, 80)).trim(),
    description: (parsed?.description || text).trim() + `\n\n---\n_Voice note:_ ${text}`,
    // An explicit choice in the UI wins over what the model guessed.
    agent: defaults.agent ?? agent ?? "claude",
    repo: defaults.repo ?? repo ?? defaults.fallbackRepo,
  };
}
