# Use the board

Each sprint shows as columns of cards. Drag a card to any column, or nudge it
one column with `‹` and `›`. `↻` reloads the board, and **⚑ Report issue**
opens a new GitHub issue. The mod remembers the last board and the sprints you
selected.

On a scrum board you can select several sprints. Click a sprint chip to add or
remove it; at least one stays selected. The board shows their cards together.

![A sprint's cards in four columns](img/board.png)

Click a card to open the issue in an overlay with its description and comments.

![The issue overlay with its description and comments](img/issue.png)

In the overlay you can add or remove labels, edit the description, and add a
comment. Click the assignee to search the people Jira lets you assign, pick
one, or pick **Unassigned**. Esc closes the picker first.

Fields listed in [`detailEditable`](configuration.md) are editable too. Click a
single select's value to open a dropdown of its options and **None**; click a
multi-select's toggles to add or remove options; click a text or number
value to open an input, and press Enter or **Save**. A field Jira doesn't offer
for editing stays read-only, and if Jira refuses a change, its message shows
under the field.

You can select text in the description and comments with the mouse and copy
it.

Press Esc, click `✕`, or click outside the overlay to close it. **Open in Jira**
takes you to the issue in your browser. Right-click a card for the same actions
and the agent ones.

Below the sprints, a row of chips filters the cards, by assignee unless you
configure other fields. Select values to show only the matching cards, and
press **Clear** to show them all again. While a filter is on, each column counts
`shown / total`.

![The board filtered to one assignee, with Clear next to the chips](img/filter.png)

## Commands

Run these with `herdr-app do`, or bind them in `keys.json`.

| Command | What it does |
| --- | --- |
| `jira.reload` | Reloads the board. |
| `jira.settings` | Opens the settings panel. |
| `jira.open:KEY` | Opens the issue overlay. |
| `jira.edit:FIELD` | In the open issue overlay, opens the editor of a field listed in `detailEditable` (again to close it). |
| `jira.set:FIELD:VALUE` | In the open issue overlay, sets a field listed in `detailEditable`. A select takes an option's name or id, and `None` clears it; a multi-select takes a comma-separated list; text and number take the text. |
| `jira.send:KEY` | Opens the send dialog. |
| `jira.send:KEY:now` | Starts the agent at once, with the configured command and context, the last or configured folder, and no extra instructions. |
| `jira.move:KEY:next`, `jira.move:KEY:prev` | Moves the card one column. |
| `jira.sprint:ID` | Toggles a sprint chip. |
| `jira.filter:FIELD:VALUE` | Toggles a filter chip. |
| `jira.filter` | Clears the filters. |
