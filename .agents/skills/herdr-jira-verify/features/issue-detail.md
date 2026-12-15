# Issue detail

Clicking a card opens the issue in an overlay over the board, with its
status, people, priority, labels, description, and comments. From the
overlay a person edits labels, the description, and the assignee, adds a
comment, opens the issue in Jira, or sends it to an agent.

## Sub-features

- `detail-open` shows the overlay for an issue.
- `detail-close` closes it with Esc, `✕`, or a click outside.
- `detail-labels` adds and removes labels.
- `detail-description` edits the description.
- `detail-comment` adds a comment.
- `detail-select-text` selects and copies text in the description,
  comments, and other long fields (selectable `TextView`s).
- `detail-assign` searches people and assigns, or picks `Unassigned`.
- `detail-open-in-jira` opens the issue in the browser.
- `detail-context-menu` right-clicking a card offers the same actions.

## How to get to it (user POV)

- Click a card, or run `jira.open:KEY`.
- Right-click a card for the menu.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`.

- **Open.** Run `scripts/dev-drive issue jira.open:DEMO-1`. The overlay
  shows `Task`, `DEMO-1`, an `In Progress` pill, `Send to agent`,
  `Open in Jira ↗`, the title `Set up CI pipeline`, assignee and reporter
  `Fake Tester`, priority `High`, label `ci`, the description starting
  `Wire up CI so every push runs the test suite.`, and `COMMENTS 5`.
- **Proof.** `dist/verify/issue-small.png`.

## Gotchas

- Only `detail-open` has a command. Every edit, close, and menu action is
  click- or keyboard-only, so it is not agent-drivable. Report each one
  unverified, or ask the person to do it, then `herdr-app shot` and read
  the fake's issue to prove the write.
- The overlay loads detail fields after it opens. The 1.5 s wait in
  `dev-drive` covers the fake; a slower site needs a later shot.
