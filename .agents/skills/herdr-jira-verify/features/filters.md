# Filters

A row of chips under the sprints filters the cards, by assignee unless the
config names other fields. Selecting values shows only matching cards,
column headers count `shown / total`, and `Clear` shows everything again.

## Sub-features

- `filter-toggle` selects or deselects one value chip.
- `filter-counts` shows `shown / total` in each column while a filter is on.
- `filter-clear` removes every filter.

## How to get to it (user POV)

- Click a chip in the `ASSIGNEE` row (`Fake Tester`, `Unassigned`), or run
  `jira.filter:FIELD:VALUE`.
- Click `Clear`, or run `jira.filter`.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`, with only `Sprint 1` selected.

- **Toggle.** Run `scripts/dev-drive filter jira.filter:assignee:Unassigned`.
  The `Unassigned` chip is selected, `Clear` appears, and the columns read
  `To Do · 1 / 2` (DEMO-2), `In Progress · 0 / 1`, `In Review · 0 / 1`,
  `Done · 1` (DEMO-5).
- **Toggle off.** Run `scripts/dev-drive filter-off jira.filter:assignee:Unassigned jira.filter:assignee:Unassigned`.
  No chip is selected, there is no `Clear`, and the counts are plain again.
- **Clear.** Run `scripts/dev-drive filter-clear "jira.filter:assignee:Fake Tester" jira.filter`.
  All five Sprint 1 cards show and `Clear` is gone.
- **Proof.** `dist/verify/{filter,filter-off,filter-clear}-small.png`.

## Gotchas

- The value is the chip's label, spaces included. Quote it for the shell:
  `"jira.filter:assignee:Fake Tester"`.
- Filters are not remembered, so a new tab starts unfiltered. Within a
  tab they survive board and sprint switches and reloads.
- A field with empty values gets a `None` chip (shown as `Unassigned` for
  the assignee).
- A column with every card shown keeps its plain count (`Done · 1`), so
  check a column that lost cards.
