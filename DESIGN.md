# Agentic OS — Design System ("Canopy & Loam")

## Concept Card (Awwwards + Impeccable + Hallmark)

```
Idea:        A calm botanical command sanctuary where your day, memory, learning, and agents breathe at a human pace.
Metaphor:    A sunlit forest study desk — deep loam, woven moss, warm cedar parchment, morning dew, and fine botanical drafting lines.
Signature:   The Living Canopy Core — a breathing WebGL jade-and-amber dewdrop sphere framed by Oryzo-inspired dashed botanical compass rings, shifting organically with agent activity and voice level.
Emotion:     Unrushed clarity, grounded calm, quiet mastery within the first 3 seconds.
Motion verb: "settle like leaves on still water" — damped exponential deceleration (cubic-bezier(0.22, 1, 0.36, 1)), zero bounce, zero jitter, never blocking work.
Screenshot:  Home & Today showing the sunlit Horizon contour cover, warm oat-cream Literata display type, matte moss-loam panels, and the breathing jade Core stage.
```

## Reference Lineage

- **Motion & Tactile Inspiration:** `https://oryzo.ai/` (measured live via Playwright recon) — warm dark loam (`#100904`) & cedar (`#382416`), botanical moss (`#445231` / `#5d6c49`), warm oat parchment (`#ffedd7`), terracotta ember (`#dc5000`), `Literata` + humanist sans + `DM Mono`, delicate dashed circular compass reticles, dappled warm light, and silky damped transitions.
- **Structure Preservation:** 100% of Agentic OS routes, navigation, features, APIs, and tests stay intact (`Home`, `Inbox`, `Room`, `Chats`, `Today`, `Mirror`, `Goals`, `Buddy`, `Memory`, `Learning`, `Agents`, `Website`, `Settings`, `Focus`, `Auth`).

## Palette Tokens

| Role | Token | Value | Purpose |
|---|---|---|---|
| Ground | `--color-bg` | `#11130f` | Deep forest loam canvas |
| Raised Ground | `--color-bg-raised` | `#181b15` | Elevated bark / modal & sidebar base |
| Surface | `--color-panel` | `rgb(243 234 217 / 0.032)` | Matte botanical stone/bark panel tint |
| Surface Hi | `--color-panel-hi` | `rgb(243 234 217 / 0.062)` | Active / hovered surface |
| Canopy Cover | `--color-canopy` | `#1c2218` | Featured hero & Horizon cover ground |
| Line | `--color-line` | `rgb(236 226 206 / 0.095)` | Quiet organic hairline divider |
| Line Hi | `--color-line-hi` | `rgb(236 226 206 / 0.18)` | Emphasized border / active hover edge |
| Text | `--color-text` | `#f3ead9` | Warm oat parchment ink (~13.8:1 contrast) |
| Muted | `--color-muted` | `#b3ac9d` | Warm limestone secondary copy (>7.2:1) |
| Faint | `--color-faint` | `#8f897a` | Lichen stone captions (≥4.6:1 AA) |
| Primary OS Light | `--color-hud` | `#96b885` | Sunlit sage fern (OS voice, active indicators, focus) |
| Warm Accent | `--color-accent` | `#df925c` | Golden cedar / terracotta dawn sunlight |
| Deep Moss | `--color-moss` | `#445231` | Botanical moss highlight (from Oryzo) |
| Light Moss | `--color-moss-light` | `#5d6c49` | Sunlit fern moss (from Oryzo) |
| Claude | `--color-claude` | `#df865b` | Terracotta clay |
| Codex | `--color-codex` | `#7da9ba` | Alpine creek slate-blue |
| OpenCode | `--color-opencode` | `#7ec08a` | Meadow fern |
| Hermes | `--color-hermes` | `#c9a574` | Warm amber resin |
| Command | `--color-command` | `#87b6a7` | Eucalyptus mist |
| OK / Warn / Bad | `--color-ok / --color-warn / --color-bad` | `#7ec48c` / `#e4b861` / `#d97568` | Natural meadow, ochre, dried clay |

## Typography

- **Display (`--font-display`):** `Literata` (optical-sized warm literary serif, 400–600, tight negative tracking `-0.025em` to `-0.035em` on hero `h1`, optical balance).
- **UI & Body (`--font-sans`):** `Plus Jakarta Sans` (humanist sans, 400–600, body `15–16px`, comfortable `1.5` leading).
- **Data & Timestamps (`--font-mono`):** `DM Mono` (calm tabular numerals `.tnum`, time readouts, keyboard hints).
- **Label Discipline (Hallmark Floor #9):** No tracked all-caps eyebrow kickers. Section and readout labels (`.hud-label`) use sentence-case calm typography (`12px`, `font-sans`, `font-weight: 500`, untracked, warm lichen/sage tone).

## Motion System ("Settle Like Leaves")

- **Primary Curve:** `--ease-out-expo: cubic-bezier(0.22, 1, 0.36, 1)` (unhurried exponential settle).
- **Breathing Curve:** `--ease-breath: cubic-bezier(0.37, 0, 0.63, 1)` (ambient canopy light & dewdrop breath).
- **React-Bits Inspired Primitives (`components/calm-motion.tsx`):**
  - `SpotlightTracker`: Global lightweight pointer-light binder updating `--spot-x` / `--spot-y` on `.panel` / `.lift` surfaces so warm dappled sunlight glides softly across cards without triggering React re-renders.
  - `SplitReveal`: Calm line/word veil reveal using `clip-path` + gentle `translateY` on hero titles, visible by default with scripting off, instant under `prefers-reduced-motion`.
  - `CanopyReticle`: Oryzo-inspired subtle dashed circular compass SVG with slow `54s` ambient rotation (paused offscreen and disabled under reduced motion).
- **Hover Stability (Impeccable Craft Floor):** Hovered elements keep their hit targets stationary (`lift` illuminates border & soft warm shadow or lifts inner surface cleanly without edge-flicker). Never `transition: all`. Never animate `width`/`height`/`top`/`left`.
- **Reduced Motion:** Every continuous animation, spotlight, shader movement, and reveal collapses gracefully to crisp opacity/color feedback with zero spatial jump.
