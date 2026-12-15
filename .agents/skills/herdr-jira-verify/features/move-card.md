# Move a card

A person moves a card to another column with `‹`/`›` or by dragging it.
The mod takes the Jira transition that leads to a status in that column,
then shows the card there.

## Sub-features

- `move-next` moves one column right.
- `move-prev` moves one column left.
- `move-drag` drops a card on any column.
- `move-blocked` shows a notice when no Jira transition leads there.

## How to get to it (user POV)

- Click `›` or `‹` at the bottom of a card, or run
  `jira.move:KEY:next` / `jira.move:KEY:prev`.
- Drag a card to another column.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`. Start the fake yourself so its state survives
  the drive, and wait until it listens:
  `node test/fake-jira.mjs >/dev/null 2>&1 & fake=$!; until curl -s -o /dev/null 127.0.0.1:8737/; do sleep 0.1; done`.

- **Next.** Run `scripts/dev-drive move jira.move:DEMO-2:next`. DEMO-2
  shows under `In Progress · 2` and `To Do · 1` holds only DEMO-3.
- **Side effect.** Run
  `curl -s -u fake@example.com:fake-token '127.0.0.1:8737/rest/api/3/issue/DEMO-2?fields=status' | jq -r .fields.status.name`.
  It prints `In Progress`.
- **Prev.** Run `scripts/dev-drive move-prev jira.move:DEMO-1:prev`, then
  the same `curl` for DEMO-1. The card is in `To Do` and the fake says
  `To Do`.
- **Blocked.** Run `scripts/dev-drive move-blocked jira.move:DEMO-5:prev`.
  A red line reads `DEMO-5 can't move to "In Review": no Jira transition
  leads there from its current status`, DEMO-5 stays under `Done · 1`, and
  the `curl` for DEMO-5 prints `Done` (Done's only transition is Reopen,
  to To Do).
- **Proof.** `dist/verify/{move,move-prev,move-blocked}-small.png` plus
  the `curl` outputs. Then `kill $fake`.

## Gotchas

- `dev-drive` resets the fake at its start, so read the side effect after
  each drive, before the next one.
- `‹` on the first column and `›` on the last are disabled, and the
  command does nothing there.
- `move-drag` has no command. It is not agent-drivable; report it
  unverified.
