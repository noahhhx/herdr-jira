# Changelog

Versions follow [Semantic Versioning](https://semver.org). 0.0.x releases are
early previews; 0.1.0 will be the first polished one.

## Unreleased

- Edit custom fields (#22): `detailEditable` in the config lists fields of
  `detail` that the issue overlay can edit, such as `["customfield_10062"]`.
  A single select opens a dropdown (with "None" to clear), a multi-select is
  toggles, and a text or number field opens an input. Jira's edit screen decides
  what can be edited; other fields stay read-only, and a refused write shows
  Jira's message on the field's row. `jira.edit:FIELD` and `jira.set:FIELD:VALUE`
  do the same from a script. It defaults to none, so nothing changes until you set it.

## [0.0.4] - 2026-12-16

- Show empty fields (#17): `detailShowEmpty` in the config lists field ids
  whose rows in the issue overlay show "None" when unset, such as
  `["customfield_10062"]`. It defaults to none, so nothing changes until you set it.
- Name custom fields (#7): `names` in the config maps a field id to a display
  name, such as `{"customfield_10062": "Document Update"}`. The issue overlay,
  filters, settings panel, and agent's first message show the name instead of
  the id.
- Fix: dragging across the issue description or a comment highlights the text
  again, and Ctrl+C copies it (#8).
- Docs: the install guide shows how to add a **Jira** button with an icon to
  the right end of Herdr's tab bar.

## [0.0.3] - 2026-12-15

- Update from inside Herdr: the mod checks GitHub for a newer release, shows a
  toast once per release, and adds a **⬆ Update** button next to ⚙ that installs
  it in one click.
- Status colors: column headers get a dot and a tinted title, cards a stripe,
  and the issue overlay's status pill matches, all in the color of the status.
  Set them with `colors.categories` and `colors.statuses` in the config file
  (theme names, `#rrggbb`, or `none`).
- Pick skills in **Send to agent** (#4): the dialog lists the skills under
  `agent.skills.global` and, in the chosen folder, `agent.skills.local`, and
  adds the chosen ones (name and `SKILL.md` path) to the agent's first message.
  Your choice is remembered per folder, and `agent.skills.default` names the
  skills that start selected.
- Development info: add `development` to `card` or `detail` to show a badge
  such as `⑂ 1 PR merged · 11 commits` on cards and a Development section,
  listing pull requests and branches, in the issue overlay.
- The issue overlay is 75% of the pane wide by default; set it with
  `detailWidth` (30 to 100).
- Settings sections start closed; click a header to open it.
- Select and copy text in the issue description and comments.
- Fix: columns scroll again (#2).
- Fix: the mouse wheel over an overlay no longer scrolls the board behind it.

## [0.0.2] - 2026-12-15

- Toggle several sprints on the board: sprint chips work like filter chips,
  the board shows the union of the selected sprints' issues, and the
  selection is remembered per site. New `jira.sprint:ID` command.
- Change an issue's assignee from the issue detail.
- Columns get a scrollbar that appears on scroll; drag the thumb or pan with
  the middle mouse button.
- "⚑ Report issue" button next to settings, opening the GitHub issue chooser.
- Fix: saving settings failed on Herdr 0.1.21 because the config folder
  couldn't be created (#1).
- Docs moved to a site at https://noahhhx.github.io/herdr-jira/, covering
  install, opening the board from a shell, a key or a tab-bar button, board
  use, sending to an agent, and configuration.

## [0.0.1] - 2026-12-14

First release.

- Board view: pick a board and sprint, see its issues in the board's columns,
  move an issue by dragging its card or with `‹` / `›`.
- Issue overlay with configurable fields, the description and the comment thread.
- Filter chips per configured field (assignee by default).
- Settings panel that edits `~/.config/herdr-jira/config.json`.
- Send to agent: start a coding agent (pi by default, or any command
  that takes its first message as an argument) on an issue in a
  new Herdr tab, with its state shown as a badge on the card.
- Commands: `jira.reload`, `jira.settings`, `jira.open`, `jira.send`, `jira.move`,
  `jira.filter`.

[0.0.4]: https://github.com/noahhhx/herdr-jira/releases/tag/v0.0.4
[0.0.3]: https://github.com/noahhhx/herdr-jira/releases/tag/v0.0.3
[0.0.2]: https://github.com/noahhhx/herdr-jira/releases/tag/v0.0.2
[0.0.1]: https://github.com/noahhhx/herdr-jira/releases/tag/v0.0.1
