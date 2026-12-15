![Agentic OS. Run coding agents from your phone.](docs/showcase/horizon.svg)

# Agent Dashboard

Start a coding task on your phone, close the tab, and come back to a branch, a question, or a pull request. **Agentic OS** is a self-hosted Next.js app with a separate worker that keeps the job running on your server. The owner can run Claude Code, Codex and OpenCode on a VPS, or use Codex cloud through Linear.

[See a coding session](#a-coding-session) · [Plan a day](#plan-a-day) · [How it works](#how-it-works) · [Run it locally](#run-it-locally) · [Operator guide](docs/operations.md)

> The screenshots show the real interface with fictional projects and accounts. The jobs and progress shown are examples.

## A coding session

Imagine a tester sends you a screenshot while you're away from your desk. Long trail names disappear under the map controls. You have five minutes and a phone.

**1. Give the agent a reproducible task.** Open **Agents → New chat**, pick a repository and a coding agent, then type or dictate this brief.

> On a 375 px screen, long route names overlap the map controls. Reproduce it with a 60-character name, fix the layout, and add a regression test. Keep the desktop layout unchanged. Open a PR for review and stop before merging or deploying.

**2. Leave the tab.** The runner works in a Git worktree. When you return, **Active** shows what's running and what's waiting for a slot. The heartbeat tells you whether the runner is reachable. A stale badge means the dashboard hasn't been able to refresh.

![Command center showing running and queued work for the example trail map project](docs/showcase/active.png)

**3. Review a decision.** A second agent working on offline maps asks whether a 20 MB download is acceptable. Reply with a smaller limit, approve the proposal, or decline it. Declining records the decision without starting another turn.

![An agent asks for approval to include a 20 MB offline map download](docs/showcase/approval.png)

**4. Check the result.** Open the chat to read the report and follow the pull request to GitHub. If a turn was interrupted, review **Blocked** before resuming. **History** shows up to 50 finished turns, including duration and any cost the provider reports.

> **What approval means**
> An agent requests a decision by ending its reply with `APPROVAL REQUIRED: <request>`. This pauses the runner's automatic publishing and relay for that turn. It cannot prevent a CLI from executing a command or undo anything already run. Read the [delivery defaults](docs/operations.md#delivery-preference) before connecting a repository.

[Command center controls and recovery](docs/command-center.md) · [Continue a desktop session on the server](docs/operations.md#pc-hand-off)

<details>
<summary><strong>What if I started on my laptop?</strong></summary>

Use the [handoff tool](docs/operations.md#pc-hand-off) to push your branch and open a server chat on it. A chat that exists only on your laptop stays there until you hand it off. Review the branch and handoff summary before continuing.

</details>

## Plan a day

You can use the planner without running a coding agent. Suppose you're working towards your first 10K. Pin the goal, set a reminder, and reserve 25 minutes to map a route.

<table>
<tr>
<th width="33%">Pin the goal</th>
<th width="33%">Track the week</th>
<th width="33%">Reflect privately</th>
</tr>
<tr>
<td valign="top"><img src="docs/showcase/form-phone.png" alt="Vision editor with a goal, optional reason, reminder time and color" width="100%"></td>
<td valign="top"><img src="docs/showcase/today-phone.png" alt="Today with a rising sun, the last seven days and a completed trail run check-in" width="100%"></td>
<td valign="top"><img src="docs/showcase/reflect-phone.png" alt="Owner's dated Mirror note about choosing a shorter route" width="100%"></td>
</tr>
</table>

- **Vision board.** Write down why the goal matters. A daily reminder is optional. Check in early and that day's reminder stays quiet.
- **Time blocking.** Pick 15, 25, 45 or 60 minutes. If the time is taken, the app suggests another opening when one exists. Local blocks work without Google Calendar.
- **Tracking.** The sun rises as you finish tasks, habits, blocks and check-ins. A block linked to a task counts once. Tap any of the last seven days to see its totals.
- **Mirror.** The owner can save a short reflection or skip it. Other accounts have their own plans and check-ins. They have no access to the owner's mirror, portrait or notes.

[Daily planning guide](docs/daily-planning.md) · [Set up an iPhone widget](deploy/WIDGET.md)

<details>
<summary><strong>See the iPhone home screen widget</strong></summary>

The read-only widget puts the day’s priorities and progress on the home screen. This preview uses the project’s fixed test data.

<img src="deploy/widget-previews/today-medium.png" width="420" alt="Medium Today widget with priorities and progress">

</details>

## How it works

```mermaid
flowchart LR
  Phone["Phone or desktop"] --> Web["Next.js dashboard"]
  Web -->|Local job| Queue["Job inbox"]
  Queue --> Runner["VPS runner"]
  Runner --> Tree["Git worktree"]
  Tree -->|When published| PR["GitHub pull request"]
  Runner -->|Progress and replies| Web
  Web -->|Codex cloud| Linear["Linear"]
  Linear --> Cloud["Codex for Linear"]
```

| What you want to do | Where to start |
| --- | --- |
| Run a coding task on your own machine or VPS | **Agents** for the owner. See the [runner](runner/index.ts) and [repository allowlist](docs/operations.md#repos). |
| Track work in Linear or send it to Codex cloud | **New chat** and the [Linear conventions](docs/operations.md#linear-conventions). |
| Talk through a plan or dictate a task | **Voice** and the [voice setup](docs/operations.md#core-voice-conversation). |
| Inspect the implementation | [Pages and APIs](app/) · [Components](components/) · [Shared logic](lib/) · [Runner](runner/) · [Tests and deployment](deploy/) |

## Run it locally

Use Node.js 24 and npm, as in [GitHub Actions](.github/workflows/dashboard.yml). Start with the web app and a fresh local data directory. Keep development separate from any live runner.

```sh
git clone https://github.com/Lindidevv/agent-dashboard.git
cd agent-dashboard
npm ci
```

Create a private `.env.local` file at the repository root. Use a different random value for each setting.

```dotenv
DASHBOARD_PASSWORD=replace-with-a-long-private-password
SESSION_SECRET=replace-with-a-separate-random-secret
DATA_DIR=./data
WORK_DIR=./data/work
```

Run `npm run dev -- --webpack`, open [localhost:3100](http://localhost:3100) and sign in with the owner password. Open **Today** to try a vision and a time block. Coding jobs and reminder delivery require the separate runner.

**Before enabling the runner**, review the [VPS setup](docs/operations.md#vps), the [delivery policy](docs/operations.md#delivery-preference) and the [account boundaries](lib/guard.ts). The coding CLIs can modify files and publish changes with the server account's permissions. Use a dedicated account and start with a disposable repository.

### Check a change

```sh
npm run typecheck
npm test
npm run build
```

For a two-account walkthrough with temporary test data, follow the [browser test instructions](docs/daily-planning.md#local-verification).

[Full setup and operations reference](docs/operations.md) · [Deployment scripts](deploy/) · [Voice review](deploy/voice-review.md)
