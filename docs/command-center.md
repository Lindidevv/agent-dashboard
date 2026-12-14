# Agent command center

Open **Agents** for the live board. Coding actions, repository search and recovery remain owner-only. The board covers the four VPS agents. Codex cloud conversations still run through Linear.

## Using the board

- **Active** shows running turns, handoff preparation and the queue for each agent. Expand the file and command counts to see recent paths and the latest event. File counts reflect the events the agent emitted. They can differ from a Git diff.
- **Approvals** shows explicit requests. An agent asks by ending its answer with `APPROVAL REQUIRED: <one specific request>` on a single line. Confirming approval sends that request back to the agent. Declining records the decision without launching another turn. The runner holds its automatic push and relay while awaiting a decision. This convention cannot intercept commands a CLI has already executed.
- **Blocked** includes failed and cancelled turns. Review what happened before resuming. After a restart, an already accepted next reply can be reviewed and sent separately. The interrupted turn itself is never automatically replayed.
- **Completed** contains recent completed turns and archived chats. The chat list still provides the longer archive. **History** lists up to 50 finished turns with duration, result and any cost the provider reported.
- **Search** or Ctrl/Cmd+K covers project names, conversation content, tasks, memory, rooms and navigation. Results open the matching project filter, job, task or memory query.
- Text drafts survive a reload in the same tab. Closing the tab can discard them. Recordings and skill selections are not retained.

## Interpreting status

The visible board refreshes about every four seconds. A stale badge appears after two failed polls or when the browser reports it is offline. Returning to the tab or reconnecting triggers a refresh. The runner heartbeat has a separate 30-second warning. The web process can remain available while the worker is stopped.

CPU is a change between samples. Memory and disk show host and data-volume use. Linux I/O pressure measures time with at least one task waiting on I/O over the last ten seconds. Process memory measures the local agent CLI only. Child processes, remote containers and cloud execution are outside that figure. A dash means no sample was available.

## Recovery

Requests move from `inbox/` to `inbox/claimed/` under the configured data directory. Temporary errors back off from 2 to 32 seconds. Six failed attempts put the original request in `inbox/failed/`. Retry counters reset on process restart. Malformed requests go directly to the failed folder. The owner can retry delivery from Agents. A malformed file must be repaired before retry will work.

Job changes and the last 200 event IDs are stored together. A stale control action is recorded in the chat log. A startup read failure leaves the job in recovery and pauses imports and Linear sync until it can be loaded. Already recovered jobs remain available. Inspect persistent read or write failures on the host before retrying.

## Release procedure

Use Node 24. Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build`. The test harness disables Sol. On Linux also run `python3 -B -m unittest discover -s deploy -p widget_token_test.py`. Linux CI runs these checks. No external model is needed for the runner fixtures.

The first upgrade from a legacy runner requires a planned idle window. Check active chats, rooms and handoffs before stopping the old runner. The release script refuses to automatically stop a runner that cannot acknowledge a drain. Use a full release when changing the runner, inbox protocol or shared schemas. Use the web-only procedure in README for compatible UI-only changes.

For a full release, `bash deploy/update.sh` stages main next to the live checkout. Allow disk space for both copies. It waits up to 30 minutes for active turns, agent slots, tracked sync work, handoffs and skill installs. It also checks the web login and a fresh runner heartbeat before accepting new work. If activation fails, the script attempts to restore the previous checkout and configuration. Verify service status and the reported commit after a release. Existing installations should apply the longer runner stop timeout from setup.sh before relying on manual restarts.

The drain covers work tracked by the scheduler. Detached background integrations may still be completing their own writes. The release does not roll back user data. Prior releases and private configuration backups remain on the host for recovery.

## Pending integrations

The reviewed base was `c726376`. Recheck [PR 46](https://github.com/Lindidevv/agent-dashboard/pull/46) against the scheduler, room engine and account checks. [PR 47](https://github.com/Lindidevv/agent-dashboard/pull/47) also edits job storage. [PR 48](https://github.com/Lindidevv/agent-dashboard/pull/48) touches Today and the shell. Run the account and runner tests again after resolving those overlaps.
