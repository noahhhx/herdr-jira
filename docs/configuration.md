# Configure herdr-jira

Press ⚙ on the board to edit the settings in a panel. Each section starts
closed; click its header to open or close it. **Save** writes
`~/.config/herdr-jira/config.json` and reloads the board. It refuses to save if
the file changed on disk after you opened the panel. You can also edit the file
yourself. Every key is optional, and these are the defaults:

```json
{
  "credentials": "~/.config/herdr-jira/credentials.json",
  "boards": [],
  "card": ["key", "summary", "assignee", "priority"],
  "detail": ["summary", "status", "assignee", "reporter", "priority", "issuetype", "labels", "created", "updated", "description", "comment"],
  "detailWidth": 75,
  "filters": ["assignee"],
  "names": {},
  "colors": {
    "categories": { "new": "accent", "indeterminate": "working", "done": "ansi2" },
    "statuses": {}
  },
  "agent": {
    "command": ["pi"],
    "prompt": "",
    "folder": "~",
    "context": ["issuetype", "status", "priority", "labels", "description", "comment"],
    "skills": {
      "global": ["~/.claude/skills", "~/.agents/skills"],
      "local": [".claude/skills", ".agents/skills"],
      "default": []
    }
  }
}
```

| Key | What it sets |
| --- | --- |
| `credentials` | The path to your credentials file. |
| `boards` | The board ids to offer. Empty offers every board of the credentials' `project`. |
| `card` | The fields on each card, in order. |
| `detail` | The fields in the issue overlay, in order. The key and summary always head the overlay, and empty values are skipped. |
| `detailShowEmpty` | Field ids whose rows in the issue overlay show even when empty, as "None". Others are skipped when empty. Defaults to none. Set it in the config file; the settings panel keeps it. |
| `detailEditable` | Field ids from `detail` that the overlay lets you edit, such as `["customfield_10062"]`. Jira's edit screen decides how: a single select (or radio) opens a dropdown with the allowed values and "None"; a multi-select (or checkboxes) is a row of toggles; a text, multi-line text or number field opens an input. A field Jira doesn't offer for editing on that issue, or of another type, stays read-only. Listed fields show even when empty, as "None". Defaults to none. Set it in the config file; the settings panel keeps it. |
| `detailWidth` | The issue overlay's width, in percent of the pane, from 30 to 100. The overlay grows and shrinks with the pane. Set it in the config file; the settings panel keeps it. |
| `filters` | The fields you can filter by, in order. May be empty. |
| `names` | A display name per field id, such as `{"customfield_10062": "Document Update"}`. It labels the field in the issue overlay, on filters, in the settings panel, and in the agent's first message. Set it in the config file; the settings panel keeps it. |
| `colors.categories` | The color of each Jira status category: `new` (To Do), `indeterminate` (In Progress) and `done`. A key you leave out keeps its default. |
| `colors.statuses` | A color per Jira status name, matched case-insensitively, such as `{"In Review": "ansi5"}`. It wins over the category. |
| `agent.command` | The agent program and its arguments. The issue goes last, as the agent's first message. |
| `agent.prompt` | Text put before every issue. |
| `agent.folder` | Where the agent starts until you pick another folder. `~/` works. |
| `agent.context` | The issue fields that go into the agent's first message. |
| `agent.skills.global` | Absolute folders that hold skills, for your user. `~/` works. |
| `agent.skills.local` | Folders that hold skills, relative to the folder you pick in the dialog. |
| `agent.skills.default` | Names of skills that start selected. For a name found in both groups, the folder's skill is selected. |

A skill is a subfolder that holds a `SKILL.md`. The skill settings are in the
config file only; the settings panel keeps what is there.

The fields are `key`, `summary`, `status`, `assignee`, `reporter`, `priority`,
`issuetype`, `labels`, `created`, `updated`, `description`, `comment`, and
`development`. On a
card, `comment` is the comment count. In the overlay, it is the comment thread,
oldest first. Any other id, such as `customfield_10016`, is fetched from Jira and
shown as plain text, labelled by its id unless `names` gives it a name.

`development` is off by default. On a card it is a badge such as
`⑂ 1 PR merged · 11 commits`, filled in after the board renders. In the overlay it
is a section listing each pull request (status, `source → destination`, repo) and
branch; click one to open it. It costs one extra request per card, skipped for
issues Jira says have none, and uses Jira Cloud's undocumented dev-status
endpoints.

A filter on a list field such as `labels` offers one chip
per value, and cards with no value count as `None`.

In the settings panel, `agent.command` is one line. Whitespace separates the
arguments, quotes keep spaces together as in `pi --model "my model"`, and a
backslash escapes the next character. The agent must accept its first message
as the last argument. pi, claude, codex, and gemini do.

If the config is invalid, the mod shows the problem in place of the board.

## Colors

Each column header gets a dot and a tinted title, and each card a stripe on its
left edge, in the color of its status. The issue overlay's status pill uses the
same color. A column takes the color of its first status, so a card dragged to another column
takes that status's color at once.

A color is the name of a Herdr theme color (`accent`, `working`, `blocked`,
`done`, `ansi0` to `ansi15`, and so on), so it follows your theme, or a hex
value, `"#rrggbb"` or `"#rrggbbaa"` (with opacity), such as `"#ff8800"`. `"none"` turns the color off: the header is plain and
the card has no stripe. The default for `done` is `ansi2` because Herdr's `done`
is blue in some themes, which makes To Do and Done look alike.

```json
"colors": {
  "categories": { "new": "none" },
  "statuses": { "In Review": "ansi5", "Blocked": "#ff4444" }
}
```

Status names that differ only by case, such as `In Review` and `in review`, are
an error. The colors are in the config file only; the settings panel keeps what is there.
