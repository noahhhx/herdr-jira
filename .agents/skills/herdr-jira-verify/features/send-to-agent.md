# Send to agent

A person sends an issue to a coding agent. The dialog picks an installed
agent, a folder, the issue fields to include, and extra instructions.
`Start agent` opens a tab named after the issue in that folder's space,
and the card then shows the agent's state as a badge.

## Sub-features

- `send-dialog` opens the dialog with agents, folder, context fields, and instructions.
- `send-skills` lists the skills of the global folders and of the chosen folder, and starts the chosen ones in the first message.
- `send-start` starts the agent in a new tab from the dialog.
- `send-now` starts the agent at once with the configured defaults.
- `send-badge` shows `started`, `working`, `blocked`, `done`, or `idle` on the card and in the overlay header; clicking it focuses the agent, and the card menu gains `Show agent`.
- `send-fail` posts a `Couldn't send` notification and starts nothing when the issue can't be read.

## How to get to it (user POV)

- `Send to agent` in the issue overlay or the card's right-click menu, or
  run `jira.send:KEY`.
- Run `jira.send:KEY:now` to skip the dialog.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`.

- **Dialog.** Run `scripts/dev-drive send jira.send:DEMO-2`. A dialog
  titled `Send DEMO-2 to agent` with subtitle
  `Login page crashes on empty password` shows `INSTALLED AGENTS` chips,
  a `FOLDER` input with `Browse…`, `CONTEXT` chips, `EXTRA INSTRUCTIONS`,
  and `Cancel` / `Start agent`.
- **Skills.** The person's folders may hold no skills, so give the mod some:
  make `/tmp/hj-skills/global/NAME/SKILL.md` and a repo folder with
  `.agents/skills/NAME/SKILL.md` (same name in both), then run
  `HERDR_JIRA_DEV_CONFIG='{"agent":{"folder":"/tmp/repo","skills":{"global":["/tmp/hj-skills/global"],"default":["NAME"]}}}' scripts/dev-drive send-skills jira.send:DEMO-1`.
  A `SKILLS` row shows `Global` and `This folder` chips; the shared name
  carries `(global)` / `(folder)`, and the folder one starts selected. The
  remembered last folder overrides `agent.folder`, so put the skills in it
  if it is set. Proof: `dist/verify/send-skills-small.png`.
- **Failure.** Run `scripts/dev-drive send-fail jira.send:NOPE-1:now`. No
  tab named after the issue appears (`herdr-app ls`), and Herdr shows a
  `Couldn't send` notification.
- **Proof.** `dist/verify/{send,send-fail}-small.png` and the `herdr-app ls` output.

## Gotchas

- Don't run `jira.send:KEY:now` or click `Start agent` without the
  person's say-so. It starts a real agent in a new tab, and in a new
  space when no space has the folder. Closing `dev-drive`'s tab does not
  stop it. If you start one, close the tab it made by id
  (`herdr-app ls`), and its space if the run created it.
- The folder field starts on the last folder used for the site, kept in
  `localStorage`, so it differs between machines. Don't assert its value
  or the recent-folder chips under it.
- `Browse…` opens a native folder picker. Never click it unattended.
- `send-badge` needs a running agent labelled `herdr-jira.issue=KEY`, so it
  has no unattended recipe.
