# herdr-jira verification map

This directory is the maintained source for verifying what a person can do
with the Jira mod. Read this index, then use the matching feature file as the
recipe. When a change touches a feature, drive every entry point its file
lists, not only the convenient one.

## Baseline preconditions

- The person's Herdr window is running and `herdr-app status` prints
  `"errors": []`. Never start, restart, or signal it.
- `scripts/dev-load` passes on the current checkout.
- Drive against the fake Jira on `127.0.0.1:8737`, seeded from
  `test/fixtures/seed.json`. Project `DEMO`, boards `DEMO Scrum` (scrum, id 1)
  and `DEMO Kanban` (kanban, id 2), sprints `Sprint 1` (active, id 1) and
  `Sprint 2` (future, id 2). Sprint 1 holds DEMO-1 to DEMO-5, Sprint 2 holds
  DEMO-6. You are `Fake Tester`.
- Never drive the person's real Jira site to prove a change. The move
  recipes write to Jira, and sprint toggles change what the mod remembers.

## Driving conventions

- Drive with `scripts/dev-drive NAME [COMMAND...]`. It resets the fake
  (starting it when nothing listens on 8737), installs the mod pointed at
  it, opens a new `jira verify` tab, runs each command through
  `herdr-app do`, and saves `dist/verify/NAME.png` and `NAME-small.png`.
  On exit it closes its tab, reselects the person's tab, reinstalls the mod
  with their config, and stops the fake only if it started it.
- While it runs, every open Jira tab, the person's included, shows the
  fake and loses its overlay and filters. If `herdr-app ls` shows another
  tab on the jira mod, a command may reach that instance too.
- Commands do nothing until the board has loaded, and `dev-drive` waits a
  fixed 3 s. A shot still showing `Loading boards…` is a failed run, not a
  feature bug.
- To read the fake's state after a drive, start the fake yourself first
  and wait for it:
  `node test/fake-jira.mjs >/dev/null 2>&1 & fake=$!; until curl -s -o /dev/null 127.0.0.1:8737/; do sleep 0.1; done`.
  Query it, then `kill $fake`.
- If `dev-drive` was killed (SIGKILL skips its cleanup), run
  `scripts/dev-load`, close any `jira verify` tab by id from
  `herdr-app ls`, and kill a leftover fake by its PID
  (`ss -ltnp | grep 8737`).
  Read issues with
  `curl -s -u fake@example.com:fake-token '127.0.0.1:8737/rest/api/3/issue/KEY?fields=status,labels,assignee'`.
- Commands are the mod's own (`docs/board.md`, "Commands"): `jira.reload`,
  `jira.settings`, `jira.open:KEY`, `jira.send:KEY`, `jira.send:KEY:now`,
  `jira.move:KEY:next|prev`, `jira.sprint:ID`, `jira.filter:FIELD:VALUE`,
  `jira.filter`, `jira.edit:FIELD` and `jira.set:FIELD:VALUE` (in an open issue).
- Never automate the pointer or keys on the person's display. Anything with
  no command (clicks, drags, typing in the overlay) is not agent-drivable.
  Report it as unverified with the reason, or ask the person to do it while
  you capture the result with `herdr-app shot`.

## Proof and skip reporting

- Read `NAME-small.png`. Check the Jira pane, right of the sidebar, shows
  the expected end state, not an error or `Loading boards…`.
- For a write, also read the fake's stored value. A card in a new column
  is not proof the transition reached Jira.
- `dev-drive` exits non-zero when `herdr-app status` lists errors. Treat
  that as a failure even if the screenshot looks right.
- Name the command used with every result, and list each sub-feature you
  could not drive and why.
- Proof artifacts stay in `dist/verify/` (gitignored). Never commit them:
  the sidebar shows the person's spaces and agents.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph on the
user-visible behavior, then exactly four H2 sections in this order:
`Sub-features`, `How to get to it (user POV)`, `Driving it with dev-drive`
(starting with `Preconditions:`), and `Gotchas`.

## Features

- [Board](./board.md): load, board and sprint selection, reload, what the
  mod remembers.
- [Filters](./filters.md): filter chips, `shown / total` counts, Clear.
- [Move a card](./move-card.md): `‹`/`›`, drag, and the Jira transition.
- [Issue detail](./issue-detail.md): the overlay and its edits.
- [Send to agent](./send-to-agent.md): the send dialog and starting an agent.
- [Development info](./development.md): the badge on cards and the section in
  the overlay.
- [Settings](./settings.md): the settings panel and saving it.
