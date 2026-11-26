import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-transcription-test-"));
process.env.DATA_DIR = dataDir;
process.on("exit", () => fs.rmSync(dataDir, { recursive: true, force: true }));
const { POST } = await import("../app/api/transcribe/route");

function providerKeys(t: TestContext, keys: Record<string, string>) {
  const names = ["GROQ_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_AI_API_KEY", "TRANSCRIPTION_FALLBACK_PROVIDERS"];
  const original = names.map((name) => [name, process.env[name]] as const);
  for (const name of names) {
    if (keys[name]) process.env[name] = keys[name];
    else delete process.env[name];
  }
  t.after(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}
const request = (file?: Blob, name = "voice.webm", signal?: AbortSignal) => {
  const form = new FormData();
  form.append("mode", "say");
  if (file) form.append("audio", file, name);
  return new Request("http://localhost/api/transcribe", { method: "POST", body: form, signal });
};
const voice = () => new Blob(["synthetic fixture"], { type: "audio/webm;codecs=opus" });

test("Today transcription falls back when Groq is rate limited, without re-sending personalized hints", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq", OPENAI_API_KEY: "fixture-openai", TRANSCRIPTION_FALLBACK_PROVIDERS: "1" });
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    hosts.push(new URL(url).hostname);
    assert.ok(init.signal);
    const body = init.body as FormData;
    assert.equal(body.get("response_format"), "verbose_json");
    if (hosts.length === 1) {
      assert.equal(body.get("model"), "whisper-large-v3");
      assert.ok(body.get("prompt"));
      return new Response("{}", { status: 429 });
    }
    assert.equal(body.get("model"), "whisper-1");
    assert.equal(body.get("prompt"), null);
    return Response.json({ text: "Fillo me detyrën e parë.", language: "albanian" });
  });
  const res = await POST(request(voice()));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "Fillo me detyrën e parë." });
  assert.deepEqual(hosts, ["api.groq.com", "api.openai.com"]);
});

test("Malformed upstream success is failure, not silence; Safari MP4 uses a valid MIME in Gemini", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq", GEMINI_API_KEY: "fixture-gemini", TRANSCRIPTION_FALLBACK_PROVIDERS: "1" });
  const mime: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (new URL(url).hostname === "api.groq.com") {
      const file = (init.body as FormData).get("file") as File;
      assert.equal(file.name, "voice.mp4");
      return Response.json({ unrelated: true });
    }
    mime.push(JSON.parse(String(init.body)).contents[0].parts[1].inline_data.mime_type);
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"text":"Plan the day.","language":"en"}' }] } }] });
  });
  const res = await POST(request(new Blob(["synthetic"], { type: "audio/mp4;codecs=mp4a.40.2" }), "voice.mp4"));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).text, "Plan the day.");
  assert.deepEqual(mime, ["audio/m4a"]);
});

test("Clear short speech is preserved but a silent hallucination does not retry with other providers", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq", OPENAI_API_KEY: "fixture-openai", TRANSCRIPTION_FALLBACK_PROVIDERS: "1" });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    const confident = ++calls === 1;
    return Response.json({ text: "Thank you!", segments: [{ start: 0, end: 1, text: "Thank you!", no_speech_prob: confident ? 0.03 : 0.95, avg_logprob: confident ? -0.05 : -0.98 }] });
  });
  const good = await POST(request(voice()));
  assert.equal(good.status, 200);
  assert.equal((await good.json()).text, "Thank you!");
  const quiet = await POST(request(voice()));
  assert.equal(quiet.status, 422);
  assert.match((await quiet.json()).error, /speech/i);
  assert.equal(calls, 2);
});

test("Bad uploads and already-aborted requests never reach a provider", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq" });
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected provider call"); });
  assert.equal((await POST(request())).status, 400);
  assert.equal((await POST(request(new Blob(["not audio"], { type: "text/plain" }), "bad.txt"))).status, 415);
  const big = request();
  big.headers.set("Content-Length", "99999999");
  assert.equal((await POST(big)).status, 413);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await POST(request(voice(), "voice.webm", controller.signal))).status, 408);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Provider internals do not leak; a transient failure is retried once when there's no backup", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq" });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response('{"error":{"message":"private vendor error"}}', { status: 503 }));
  const res = await POST(request(voice()));
  assert.equal(res.status, 503);
  assert.doesNotMatch((await res.json()).error, /private vendor error/);
  assert.equal(fetch.mock.callCount(), 2);
});


test("fallback to a different provider requires explicit configuration", async (t) => {
  providerKeys(t, { GROQ_API_KEY: "fixture-groq", OPENAI_API_KEY: "fixture-openai" });
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    hosts.push(new URL(url).hostname);
    return new Response("{}", { status: 401 });
  });
  assert.equal((await POST(request(voice()))).status, 502);
  assert.deepEqual(hosts, ["api.groq.com"]);
});
