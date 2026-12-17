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
- `detail-custom-fields` edits the fields in `detailEditable`: a select
  dropdown, multi-select toggles, a text or number input; a field Jira doesn't
  offer for editing stays read-only.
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
- **Custom fields.** `scripts/dev-load --fake` puts the fake's custom fields in
  `detail`, `detailEditable` and `names`. Run
  `scripts/dev-drive custom-select jira.open:DEMO-1 jira.edit:customfield_10062`:
  `DOCUMENT UPDATE` shows `Yes` with a dropdown of `None`, `Yes` (checked), `No`.
  Run `scripts/dev-drive custom-set jira.open:DEMO-1 jira.set:customfield_10062:No jira.set:customfield_10063:Windows,Linux jira.set:customfield_10066:abc`:
  the row shows `No`, the toggles `Linux` and `Windows` are checked, and
  `EFFORT` keeps `5` with `"abc" isn't a number.` under it. `INTERNAL REF` is
  not in the fake's editmeta, so it is read-only: `jira.edit:customfield_10067`
  does nothing. Read the fake's issue to prove the writes. To see Jira's own
  refusal, start the fake yourself, run `scripts/dev-load --fake --show`,
  `jira.open:DEMO-1`, then
  `curl -XPOST 127.0.0.1:8737/__fake/fault -d '{"status":500,"path":"/rest/api/3/issue/DEMO-1"}'`
  and `jira.set:customfield_10062:No`: the message shows under the field.

## Gotchas

- Only `detail-open`, and the custom-field edits (`jira.edit`, `jira.set`), have
  a command. Every other edit, close, and menu action is click- or
  keyboard-only, so it is not agent-drivable. Report each one
  unverified, or ask the person to do it, then `herdr-app shot` and read
  the fake's issue to prove the write.
- The overlay loads detail fields after it opens. The 1.5 s wait in
  `dev-drive` covers the fake; a slower site needs a later shot.
