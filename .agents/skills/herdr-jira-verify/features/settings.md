# Settings

The settings panel edits the mod's config: which boards show, the fields on
cards and in the detail view, filter fields, and agent defaults. `Save`
writes the config file the mod is using, creating its folder when needed.

## Sub-features

- `settings-open` shows the panel with the config path and current values.
- `settings-edit` changes the credentials path, boards, card and detail fields (add, custom id, ↑/↓ reorder, remove), filters, and the agent section (installed agents, command, prompt, default folder).
- `settings-invalid` opens on a bad config with an error note and default values.
- `settings-save` writes the file and reloads the board.
- `settings-cancel` leaves without writing.

## How to get to it (user POV)

- Click `⚙` at the top right of the board, or run `jira.settings`.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`.

- **Open.** Run `scripts/dev-drive settings jira.settings`. The panel
  titled `Jira settings` shows the path
  `~/.config/herdr-app/mods/jira/dev.json` (expanded), `Cancel` and
  `Save`, a `Boards` section with `DEMO Scrum` and `DEMO Kanban`, and
  `Card fields` listing `Key`, `Summary`, `Assignee`, `Priority`.
- **Proof.** `dist/verify/settings-small.png`.

## Gotchas

- Under `dev-drive` the mod reads `dev.json`, so a save writes that file,
  not the person's `~/.config/herdr-jira/config.json`. Cleanup deletes it.
- Editing, saving, and cancelling are click-only, so they are not
  agent-drivable. To prove a save, ask the person to save under
  `dev-drive`'s setup, then read the file before cleanup removes it.
- The panel prints the home directory. Keep its screenshots out of
  committed files.
