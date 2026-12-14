import { isSeat, seatByKey, seatKey } from "../lib/council";
export const str = (x: unknown, max = 600) => (typeof x === "string" ? x.slice(0, max) : x == null ? "" : String(x).slice(0, max));

// Models refer to each other by name ("Hermes", "OpenCode", "codex"): map any spelling to the agent key.
import { debaters, debaterLabel, type Room, type DebaterJSON } from "../lib/rooms";
export function keyOf(room: Room, name: unknown): string | undefined {
  const raw = str(name, 60).toLowerCase();
  const n = raw.replace(/[^a-z]/g, "");
  return debaters(room).find((d) => {
    if (
      d === raw ||
      d.replace(/[^a-z]/g, "") === n ||
      debaterLabel(d)
        .toLowerCase()
        .replace(/[^a-z]/g, "") === n
    )
      return true;
    const s = isSeat(d) ? seatByKey(seatKey(d)) : undefined;
    return !!s && (s.key === n || s.short.toLowerCase().replace(/[^a-z]/g, "") === n);
  });
}

// Only well-formed fields survive; anything a model returns in the wrong shape is dropped, so the UI
// never meets a string where it expects a list.
export function sanitizeDebater(room: Room, raw: unknown): DebaterJSON | null {
  if (!raw || typeof raw !== "object") return null;
  const j = raw as Record<string, unknown>;
  if (typeof j.position !== "string" || !j.position.trim()) return null;
  const conf = Number(j.confidence);
  const list = (x: unknown) => (Array.isArray(x) ? x : []);
  return {
    position: str(j.position, 500),
    confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf > 1 ? conf / 100 : conf)) : undefined,
    agrees_with: [
      ...new Set(
        list(j.agrees_with)
          .map((a) => keyOf(room, a))
          .filter((a): a is string => !!a),
      ),
    ],
    weakest_claims: list(j.weakest_claims)
      .filter((w): w is Record<string, unknown> => !!w && typeof w === "object")
      .slice(0, 6)
      .map((w) => ({ agent: keyOf(room, w.agent) ?? str(w.agent, 40), claim: str(w.claim, 400), why: str(w.why, 400) }))
      .filter((w) => w.claim),
    evidence: list(j.evidence)
      .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
      .slice(0, 12)
      .map((e) => ({ kind: str(e.kind, 20), ref: str(e.ref, 300) }))
      .filter((e) => e.ref),
  };
}

export function parseDebater(room: Room, text: string): DebaterJSON | null {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/g)];
  const raw = blocks.at(-1)?.[1] ?? text.match(/\{[\s\S]*"position"[\s\S]*\}/)?.[0];
  if (!raw) return null;
  try {
    return sanitizeDebater(room, JSON.parse(raw));
  } catch {
    return null;
  }
}

// One extraction pass by a free model over the agent's own words (it may only copy, not add).
