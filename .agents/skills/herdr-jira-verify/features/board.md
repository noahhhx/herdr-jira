# Board

The board shows the selected sprints of one Jira board as status columns of
cards. A person picks the board and sprints from chips, reloads it, and the
mod remembers the last board and sprint selection per Jira site.

## Sub-features

- `board-load` shows the first (or remembered) board with its active sprint's cards.
- `board-switch` switches boards from the board chips.
- `board-sprints` toggles sprint chips; the board shows the union, and at least one stays selected.
- `board-reload` re-reads config and the board from Jira.
- `board-remember` restores the last board and sprints on the next open.
- `board-report` opens the GitHub issue chooser from `⚑ Report issue`, on the board and on the error screen.
- `board-kanban` shows a kanban board, which has no sprint row.
- `board-error` shows `Jira can't load` with `↻ Retry`, `⚙`, and `⚑ Report issue`.
- `board-scroll` scrolls a column by wheel, middle-button pan, or the scrollbar thumb that fades out.

## How to get to it (user POV)

- Open a tab with the mod: `herdr-app do tab.new --name Jira --mod jira`, a
  key binding, or a tab-bar button (`docs/install.md`).
- Click a board chip (`DEMO Scrum`, `DEMO Kanban`) or a sprint chip
  (`Sprint 1`, `Sprint 2`), or run `jira.sprint:ID`.
- Click `↻` or run `jira.reload`.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`.

- **Load.** Run `scripts/dev-drive board`. Confirm only `Sprint 1` is
  selected before any sprint step; if `Sprint 2` is too, run the Restore
  step first. The pane shows `DEMO Scrum`
  selected, `Sprint 1` selected, and columns `To Do · 2`, `In Progress · 1`,
  `In Review · 1`, `Done · 1` holding DEMO-2/DEMO-3, DEMO-1, DEMO-4, DEMO-5.
- **Add a sprint.** Run `scripts/dev-drive sprints jira.sprint:2`. Both
  sprint chips are selected and `In Progress · 2` now holds DEMO-6
  `Rate limit the API`.
- **Remember.** Run `scripts/dev-drive sprints-remembered`. The new tab
  opens with both sprints still selected.
- **Restore.** Run `scripts/dev-drive sprints-restore jira.sprint:2` only
  while `Sprint 2` is selected (it is a toggle). Check the shot: only
  `Sprint 1` is selected again. Always end with this step.
- **Reload.** Run `scripts/dev-drive reload jira.reload`. The same board
  renders with no error.
- **Proof.** `dist/verify/{board,sprints,sprints-remembered,sprints-restore,reload}-small.png`.

## Gotchas

- Sprint and board memory live in the mod's `localStorage`, keyed by site
  (`http://127.0.0.1:8737` here, so the person's own memory is untouched).
  It outlives `__fake/reset` and every `dev-drive` run. A drive that
  toggles a sprint or switches boards must toggle it back, or later
  recipes start from the wrong board.
- `board-switch`, `board-kanban`, `board-report`, and `board-scroll` have
  no command. They are not agent-drivable (no pointer automation). Report
  them unverified.
- `jira.sprint:ID` on the last selected sprint does nothing: one stays
  selected.
- `board-error` needs `POST /__fake/fault` after the fake's reset, and
  `dev-drive` resets first. There is no recipe for it yet.
- The seed has no board without active or future sprints, so the
  `No active or future sprints` state has no recipe.
