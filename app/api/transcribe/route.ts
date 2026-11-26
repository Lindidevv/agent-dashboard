import { NextResponse } from "next/server";
import { transcribeDetailed, TranscriptionUnavailable } from "@/lib/groq";
import { sayVocabulary } from "@/lib/say";
import { guarded } from "@/lib/guard";

const MAX_AUDIO_BYTES = 20_000_000;
const EXTENSION: Record<string, string> = {
  "audio/webm": "webm", "video/webm": "webm", "audio/mp4": "mp4", "video/mp4": "mp4",
  "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/wav": "wav", "audio/wave": "wav", "audio/x-wav": "wav",
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "application/ogg": "ogg",
  "audio/flac": "flac", "audio/x-flac": "flac",
};
const FILE_EXTENSION = /\.(flac|mp3|mp4|mpeg|mpga|m4a|ogg|wav|webm)$/i;
const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const tooLarge = () => error("That recording is too large. Try shorter notes (20 MB maximum).", 413);

// Today's "Say it" and chat voice replies both transcribe here. The caller always sees the
// transcript before anything is saved; silence, rejected audio and provider failures are distinct.
async function POST_(request: Request) {
  if (request.signal.aborted) return error("The transcription was interrupted. Try the recording again.", 408);
  // Multipart framing is small; the actual file size is checked independently below.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES + 32_768) return tooLarge();
  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || !audio.size) return error("No recording was received. Try recording again.", 400);
  if (audio.size > MAX_AUDIO_BYTES) return tooLarge();
  const mime = audio.type.toLowerCase().split(";")[0].trim();
  const name = audio instanceof File ? audio.name : "";
  const givenExtension = FILE_EXTENSION.exec(name)?.[1].toLowerCase();
  const mimeExtension = EXTENSION[mime];
  const extension = mimeExtension
    ? (givenExtension && (givenExtension === mimeExtension || (givenExtension === "m4a" && mimeExtension === "mp4")) ? givenExtension : mimeExtension)
    : mime === "" || mime === "application/octet-stream" ? givenExtension : undefined;
  if (!extension) return error("This recording format isn't supported. Try recording again in your browser.", 415);
  const filename = givenExtension === extension && name ? name : `note.${extension}`;
  const mode = form?.get("mode");
  try {
    const { text } = await transcribeDetailed(audio, filename, {
      ...(mode === "say" ? { accurate: true, prompt: sayVocabulary() } : {}),
      signal: request.signal,
    });
    if (!text) return error("No clear speech was detected. Try another recording or type your note.", 422);
    return NextResponse.json({ text });
  } catch (err) {
    if (err instanceof TranscriptionUnavailable) return error(err.message, err.status);
    return error("Transcription failed. Try the recording again.", 502);
  }
}

export const POST = guarded(POST_);
