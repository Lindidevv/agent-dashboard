# Planning a day

Open **Today**. The sun climbs as you finish tasks, habits, independent time blocks and vision check-ins. A block linked to a task counts once. Select a day in the seven-day strip to inspect its item and check-in counts. History reflects the tasks and visions still on the board. Deleting a vision deletes its check-in history.

## Vision board

Choose **Add vision**, write what you're working towards and optionally explain why it matters. Pick a color and leave the time blank for a quiet card. Check a card once each day you make progress. Tap again to undo today's check-in. The pencil edits the card and lets you clear its time or delete it.

A reminder uses your account time zone. Cards that are due show the prompt in the app. For phone alerts, enable push on the device. The runner checks once per minute. Completed cards stay quiet. Cards due together share one push. The lock screen omits your title and reason. The existing daily notification cap applies. A stopped runner can miss the scheduled minute. It will not send a backlog on restart.

## Time blocks

Choose **Plan time**, then **Block time**. Name the activity, set a start and pick 15, 25, 45 or 60 minutes. If the slot collides, use the suggested opening when available. Start or finish the block from the timeline. Local planning works without Google Calendar. If connected, the dashboard checks the calendar for conflicts and reports a failed sync separately from a successful local save.

## Private mirror

The owner can open **Reflect** on Home or Today and write or revise a dated note. Use the calendar to revisit a date. No reflection is required to use the dashboard. New notes stay in the private day record. Existing journal entries and prior account files are left intact. Other accounts have their own board, history and time blocks. They cannot open the mirror page or use its reflection, portrait or missed-block endpoints.

## Local verification

Run `npm run typecheck`, `npm test`, then `npm run build`. For the authenticated browser smoke test install playwright-core and axe-core locally without saving, set CHROME_PATH to your Chrome executable, then run `node deploy/day-browser.mjs`. The script uses temporary local accounts and port 32891. It leaves screenshots beside the temporary data. Keep that folder private.

This release changes both the web app and runner. Use the full release procedure in the [operating guide](command-center.md) after testing in staging. Verify the owner and a new account, push permissions and a connected test calendar before enabling live reminders.
