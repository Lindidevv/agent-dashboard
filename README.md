# agent-dashboard

Personal control panel for coding agents. From the phone: pick an AI (Claude, Codex, or Codex
cloud) and a repo, talk or type, and keep chatting with it while it works → PR. Also shows what's
scheduled on the VPS.

```
/voice (New chat) ── Whisper ──┬─ plain chat ─────────────────────────┐
                               └─ "Track in Linear" ─▶ Linear issue ──┤ labels agent:<a>, repo:<name>
                                                                      ▼
  Claude / Codex: runner on the VPS ─▶ worktree ─▶ claude -p | codex exec ─▶ push ─▶ PR
                  replies: dashboard, or a Linear comment "@claude …" / "@codex …" (--resume)
  Codex cloud:    Linear issue + @Codex mention ─▶ Codex for Linear (OpenAI's cloud)
                  replies: /codex/[id] posts the mention for you, reads Codex's agent activities
  PC hand-off:    /handoff skill ─▶ pushes a branch ─▶ POST /api/handoff ─▶ VPS chat on that branch
```

## Command center

Open **Agents** for live work, approvals, recovery and history. See [the operator guide](docs/command-center.md) for usage, monitoring, and the first deployment from a legacy runner.

## Pieces

| Path | What |
|---|---|
| `app/` | Next.js 16 UI: overview (`/`), new chat (`/voice`, installable PWA), VPS chat (`/jobs/[id]`), Codex cloud chat (`/codex/[id]`) |
| `runner/` | Long-running worker, one turn per agent at a time. The only writer of `data/jobs/*.json`; the web app talks to it through `data/inbox/` |
| `lib/linear.ts` | Linear GraphQL (personal API key), incl. the Codex mention/activity bridge |
| `lib/github.ts` | Repo picker = whatever the GitHub token can access |
| `lib/groq.ts` | Whisper transcription + ticket drafting (free tier, model fallback ladder) |
| `lib/ops.ts` | `systemctl list-timers` / failed units, read-only |
| `handoff/` | `/handoff` skill + `handoff.mjs`, installed on the PC (see below) |
| `deploy/` | `setup.sh` (once), `update.sh` (every deploy) |

## Repos

The picker lists the repos in `AGENT_REPOS` (env file, comma-separated `owner/name`). To let agents
work on another repo, add it there **and** grant it on the fine-grained `GITHUB_TOKEN` (Contents +
Pull requests: write) — the token can read every public repo, so visibility alone proves nothing. Repo-specific rules for
the brief live in `lib/config.ts` (`REPO_NOTES`).

The Learning dashboard is [`Lindidevv/learning-lab`](https://github.com/Lindidevv/learning-lab).
It is explicitly included by the picker alongside the existing env allowlist, still filtered by
GitHub token access. Setup includes it alongside `383lajme` and `agent-dashboard`. The next `deploy/update.sh` run
adds it to an existing `AGENT_REPOS` list, preserving other entries (an unset or empty list
starts with those three repos). Before deploying, grant `learning-lab` on the dashboard's
fine-grained GitHub token with **Contents: write** and **Pull requests: write**. This grant
must be made in GitHub's token settings; the deployment cannot grant itself access.

## Delivery preference

Lind's standing instruction (2026-10-27): feature requests include checking the change, committing,
pushing, merging the verified change when needed, deploying through the repository's documented
production workflow, and verifying the live result. Agents should finish this without asking for
a second push/deploy request. The runner injects this preference into every new coding task.
Task-specific instructions take precedence. Preserve unrelated changes and running jobs; report
concrete delivery blockers such as missing permissions or failing checks instead of claiming success.

## Linear conventions

- `agent:claude` / `agent:codex` → runs on the VPS. `agent:codex-cloud` → Codex for Linear.
- `repo:<name>` (e.g. `repo:383lajme`) → where. Old `repo:383` / `repo:agent-dashboard` still work.
- The runner moves the issue to the first "started" state; closing the issue removes its worktree.
  Plain chats are closed with **Archive** on the chat page.
- The runner's own comments start with 🤖 and are ignored.

## VPS

- Both services run as the unprivileged `agent` user (no sudo); Claude (`bypassPermissions`) and
  Codex (`--dangerously-bypass-approvals-and-sandbox`) get full access only inside that account.
- Secrets live in `/etc/agent-dashboard.env` (root, 600). Agents get them stripped from their env,
  but run as the same user, so keep `GITHUB_TOKEN` limited to the agent repos.
- Logins (Lind's own subscriptions, official CLIs): `sudo -iu agent claude` → `/login`;
  `sudo -iu agent ~/.local/bin/codex login --device-auth`.
- Codex on the VPS and Codex cloud draw from the same ChatGPT plan limits as anything else on that
  account (incl. the 383 news pipeline's Codex auth).
- Web listens on `127.0.0.1:3100`, public only via the Cloudflare tunnel (`agents.383ks.com`).

```bash
bash deploy/setup.sh     # once
bash deploy/update.sh    # stage main, verify, drain active turns and switch
journalctl -u agent-dashboard-runner -f
```

When a feature must go live while runner jobs are active, build and verify a clean checkout of
`origin/main`, then run `bash deploy/update-web.sh /path/to/verified-checkout` as `agent`. This
stages the build, retains old static assets, fast-forwards the clean production source and restarts
only the owned web process through systemd's existing `Restart=always` policy. The runner and its
jobs stay running; new runner code takes effect at its next normal restart. Task/calendar sync also
runs from the web process. The script refuses changed production files or a different dependency
lockfile. It prints the backup path; verify the authenticated live API after promotion.

## PC hand-off

`handoff/SKILL.md` is installed to `~/.claude/skills/handoff/` and `~/.codex/skills/handoff/`,
`handoff.mjs` to `~/.agent-dashboard/`, next to `handoff.env` (`HANDOFF_TOKEN` from the VPS env file,
`AGENT_DASHBOARD_URL`). In a session: `/handoff` (Claude Code) or `$handoff` (Codex).

## Not here on purpose

- No Claude/Codex login inside the web app — the dashboard drives the official CLIs on our own
  server, and Codex cloud through Linear.
- Chats that live only on the PC can't be joined; hand them off, or use Claude Code Remote Control.

## Core voice conversation

Open **Voice → Talk**, tap the Core, and speak. With Hands-free enabled, it listens again after
answering; tap while it speaks to interrupt. Each new Talk session starts with **Voice on**; the visible speaker control can mute that session.
If your browser blocks playback, tap **Hear reply** to start the loaded answer. Actions
remain proposals until you tap Run or give an unambiguous spoken confirmation.

Core English replies use NVIDIA Magpie GPU speech when the existing `NVIDIA_API_KEY` is configured.

Memory captures (text, voice, images, video, files, links pasted or dropped on /memory) are read and filed by the runner (`runner/library.ts`): ffmpeg + Groq Whisper for speech, **Gemini** for images, video frames and PDFs — set `GEMINI_API_KEY` (free key from aistudio.google.com; `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`). Without it images and video still save and get described once the key is set. Data: `data/library/` (items, media, sections.json, sources.json); a text mirror goes to the vault under `100 - Me/memory/<Section>/`.

Learning lives at `/learning` (`lib/learning.ts`, `runner/learning.ts`): once a video, link or long note is ready the runner reads it with Groq into a thesis, 4–10 core concepts (with timestamps when the source has them), key points and recall/code/interview questions. The page plays the source video, shows the concepts, and runs spaced repetition (SM-2-style, grades Again/Hard/Good/Easy, reviews stored in `data/learning/review.json`) plus three on-demand sessions built from the analysed material: a goal plan, a code review and a mock interview. Analysis is queued automatically for new captures; old items get an **Analyze** button. Watch controls appear for uploaded videos and for YouTube/Vimeo/direct-file links (`lib/video-links.ts`).

Gmail in the Inbox is read-only (`gmail.readonly`): re-run `node handoff/google-auth.mjs` once to grant it. The runner fetches the last 7 days every 10 minutes and sorts new mail into piles (`data/mail/`).
A 1.5-second provider deadline and circuit breaker preserve the device/local fallback. Albanian
replies prefer an installed Albanian device voice.
When that language is unavailable on the device, the turn API prepares one complete WAV alongside
the answer. The text is revealed when playback starts; there are no per-sentence audio requests or
source swaps during the answer. The local fallback uses Kokoro for English and the local
Piper `sq_AL-edon-medium` voice for Albanian, so Albanian does not require a voice installed on the phone.
Its phoneme input preserves punctuation, word boundaries and Unicode decomposition for Albanian
pronunciation and sentence intonation. Phonemization uses eSpeak’s phoneme-only API rather than
synthesizing unused audio. Local Albanian inference runs in a worker so model loading cannot block the web server.
Local generation can still take longer when the shared VPS is busy.
Whisper auto-detects English and Albanian; ask “fol shqip” or “speak English” to switch. If server
speech fails, an installed device voice can take over; playback failures are shown in the Talk panel.
The first Albanian request downloads about 61 MB to `DATA_DIR/models/piper`; later requests reuse it.
`GET /api/tts?lang=sq` warms the voice. `GROQ_API_KEY` is required for transcription and Core replies.

Piper model: [Edon voice](https://huggingface.co/edonseki/folsh.ai) (CC0). Phonemization uses
`@echogarden/espeak-ng-emscripten` (GPL-3.0), loaded only by the server. The
[reference Piper runtime](https://github.com/rhasspy/piper/blob/master/src/python_run/piper/voice.py)
defines the model's phoneme padding format.

Talk preloads remote context while listening, reuses it for fifteen seconds, and reads jobs fresh
for every answer. After 650 ms of silence, it transcribes the recording and requests a short reply.
A backup language model starts after 250 ms if the primary has not answered; the losing request is
cancelled. `GROQ_VOICE_MODEL` overrides the primary voice model. `Server-Timing` on `/api/voice`
reports transcription, brain, speech and total server time. This batch pipeline does not guarantee
subsecond replies; provider latency, network and local Albanian inference still affect the wait.

Regression checks: `npm test`,
then `npm run typecheck` and `npm run build`. A phone check is still needed for microphone
permissions, Bluetooth routing, iOS playback restrictions, and perceived Albanian pronunciation.

### v4 settings (all optional, in /etc/agent-dashboard.env)
- `DASHBOARD_TZ` (default Europe/Belgrade), `PLAN_DAY_START` / `PLAN_DAY_END`, `COACH_PLAN_AT` (07:30), `COACH_RECAP_AT` (21:30), `COACH_ENABLED=0` to silence the Coach.
- `PAGESPEED_API_KEY` — Core Web Vitals on the Website page (Google Cloud → enable PageSpeed Insights API → API key). The anonymous quota is shared and usually exhausted.
- `GA4_PROPERTY_ID` — the numeric GA4 property for traffic; re-run `handoff/google-auth.mjs` once for the analytics.readonly scope.
- `MONITOR_ENABLED=0` stops the 383ks.com probes. Supabase health needs the root timer once: `bash /opt/agent-dashboard/deploy/install-db-stats.sh`.
- Council seats for the Roast room live in `council/` (copied from the roast-room skill: roster, personas, brain excerpts) and run on Nemotron.

### v5 settings (all optional, in /etc/agent-dashboard.env)
- Tasks live in the dashboard (`data/todos.json`). With TickTick connected, every task source (voice, planner, manual, email and journal) exports automatically. The runner and web server check every 30 seconds under a shared lock; Today shows sync status, failures and **Sync now**. Title, notes, priority, dates, checklist items and explicit completion/reopening sync both ways. If both apps edit the same field between checks, the dashboard wins that field; independent remote edits are preserved. Failures stay visible and retry. Deleting/undoing a dashboard task deletes its linked TickTick copy. A missing remote task raises an error and never marks local work complete.
- Planner work blocks link to a task (reused on replanning); appointments, routines and breaks stay distinct. Google Calendar holds tagged time reservations and TickTick holds the work to finish. **Complete task** checks off the work from either Tasks or the linked time block; unused reservations no longer require another checkoff. **End session only** keeps the task open without losing the time you spent. Missed work stays in its original day or All tasks unless deliberately rescheduled. Elapsed time never completes a task. Task deadlines stay separate from work sessions, which appear in TickTick notes with their full time ranges. Replanning updates tagged reservations in place and preserves appointments and past sessions. Background sync repairs missing future reservations and mirrors moved blocks.
- The Day assistant: `SOL_MODEL` (gpt-6.2-sol; needs Codex CLI ≥ 0.172 — on model_not_found it falls back to `SOL_FALLBACK_MODEL`, gpt-6.1-sol), `SOL_EFFORT` (medium), `SOL_ENABLED=0` to fall back to Nemotron/Groq everywhere. Briefings at `BRIEF_MORNING_AT` (07:30), `BRIEF_MIDDAY_AT` (13:00), `BRIEF_EVENING_AT` (21:25); progress pushes at `PROGRESS_AT` (16:00,19:00). The "still no plan" nudge moved to `COACH_PLAN_AT` 08:15. Sol runs through the agent user's Codex login (`CODEX_HOME`), one call at a time.
- The Roast room judge is Sol first, then Nemotron, then Groq.
- Memory sources: `runner/sources.ts` syncs GitHub PRs/issues (`GITHUB_READ_TOKEN`) and calendar history into `data/sources/` hourly (`SOURCES_ENABLED=0` stops it). Saved links use `FIRECRAWL_API_KEY` (article text) and `SUPADATA_API_KEY` (YouTube transcripts, native captions only).

### v5.1 settings (all optional, in /etc/agent-dashboard.env)
- Goals live in `data/goals.md`; the vault's `100 - Me/Goals.md` is a mirror once `deploy/vault-access.sh` has granted `100 - Me` (safe to re-run).
- Autopilot: `AUTOPILOT_ENABLED=0` (or the switch on Today) turns it off; times `AUTOPILOT_MORNING_AT` (07:30), `AUTOPILOT_MIDDAY_AT` (13:00), `AUTOPILOT_EVENING_AT` (21:20). Every step can be undone from Today.
- Buddy + journal: `JOURNAL_AT` (21:00), `JOURNAL_NUDGE_AT` (22:30), `BUDDY_PROFILE_AT` (03:30, Sol rewrites `data/buddy/profile.md`). Date-only task deadlines count as `TASK_DUE_DEFAULT` (18:00).
- More email: Gmail with `node handoff/google-auth.mjs --add` (also re-run it once without `--add` for the new `gmail.compose` scope — drafts only, never sends); Outlook needs `OUTLOOK_CLIENT_ID` from your own Entra app registration (personal + org accounts, public client flows on); other providers use IMAP with an app password from Settings.

## Scriptable iPhone widgets

`GET /api/widget/image?view=today|goals|focus&size=small|medium|large` renders private, uncached
PNGs from the real dashboard records. It requires its own server-only `WIDGET_READ_TOKEN` in the
Authorization bearer header. Login and handoff authentication are unchanged. New setup generates
the token; existing installations need the root-only provisioning step. Obtain the value privately
from the `WIDGET_READ_TOKEN` entry in `/etc/agent-dashboard.env`, preferably through your password
manager on the iPhone. See [deployment, retrieval, and verification instructions](deploy/WIDGET.md).

The Today and Goals dictation flow shows an editable transcript before creating
task or block suggestions. Failed uploads can be retried on the same page
without recording again. Transcription normally stays with the first configured
provider (Groq, OpenAI, then Gemini). Leave
`TRANSCRIPTION_FALLBACK_PROVIDERS` unset unless you want failed recordings to be
sent to the next configured provider and its quota. The retry does not send
personalized vocabulary to backup providers.
