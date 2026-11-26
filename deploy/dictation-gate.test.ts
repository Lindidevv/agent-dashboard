import assert from "node:assert/strict";
import { test } from "node:test";
import { createDictationGate } from "../components/transcribe-audio";

test("retry cannot overlap active or starting microphone capture", () => {
  const gate = createDictationGate();
  assert.equal(gate.beginTranscription(true), false);
  assert.equal(gate.beginTranscription(false), true);
});

test("an upload blocks a same-render retry and a new capture until it settles", () => {
  const gate = createDictationGate();
  assert.equal(gate.canToggleMic(), true);
  assert.equal(gate.beginTranscription(false), true);
  assert.equal(gate.canToggleMic(), false);
  assert.equal(gate.beginTranscription(false), false);
  gate.endTranscription();
  assert.equal(gate.canToggleMic(), true);
  assert.equal(gate.beginTranscription(false), true);
});
