# Changelog

Versions follow [Semantic Versioning](https://semver.org). 0.0.x releases are
early previews; 0.1.0 will be the first polished one.

## Unreleased

- "⚑ Report issue" button next to settings, opening the GitHub issue chooser.
- README: "Open the board" covers the shell command, a key binding and a tab-bar button.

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

[0.0.1]: https://github.com/noahhhx/herdr-jira/releases/tag/v0.0.1
