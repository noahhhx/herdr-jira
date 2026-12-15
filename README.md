# herdr-jira

Your Jira board, inside [Herdr](https://github.com/topics/herdr).

Pick a board and a sprint, and its issues appear in the board's columns. Drag a
card to move it. Click a card to read the issue. Hand the issue to a coding
agent, and watch the agent's state on the card while it works. You never open
Jira's web UI.

> This is an early release (0.0.x). Expect rough edges, and
> [report them](https://github.com/noahhhx/herdr-jira/issues/new/choose).

## The board

Each sprint shows as columns of cards. Drag a card to any column, or nudge it
one column with `‹` and `›`. `↻` reloads the board, and **⚑ Report issue**
opens a new GitHub issue. The mod remembers the last board and sprint you
opened.

Click a card to open the issue in an overlay with its description and comments.
Press Esc, click `✕`, or click outside the overlay to close it. **Open in Jira**
takes you to the issue in your browser. Right-click a card for the same actions
and the agent ones.

Below the sprints, a row of chips filters the cards, by assignee unless you
configure other fields. Select values to show only the matching cards, and
press **Clear** to show them all again. While a filter is on, each column counts
`shown / total`.

## Install

You need the Herdr desktop app, `curl`, and a Jira Cloud site with an API token.
herdr-jira is tested on Herdr 0.1.15 on Linux.

Install it with [herdr-pkg](https://github.com/manastalukdar/herdr-pkg), which
also handles updates:

```sh
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --yes
# or stay on one release:
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --ref v0.0.1 --yes
```

To install by hand, copy `mods/jira/` from this repo, or the `jira/` folder from
a [release](https://github.com/noahhhx/herdr-jira/releases) zip, to
`~/.config/herdr-app/mods/jira/`. Then run
`herdr-app check ~/.config/herdr-app/mods/jira`.

Last, give the mod your site, an
[API token](https://id.atlassian.com/manage-profile/security/api-tokens), and the
key of the project whose boards you want. Keep the file readable only by you:

```sh
mkdir -p ~/.config/herdr-jira
cat > ~/.config/herdr-jira/credentials.json <<'JSON'
{"site": "https://x.atlassian.net", "email": "you@example.com", "token": "...", "project": "KEY"}
JSON
chmod 600 ~/.config/herdr-jira/credentials.json
```

### What it runs on your machine

- It talks to your Jira site through `curl`.
- It reads your credentials and `~/.config/herdr-jira/config.json`. The settings
  panel writes that config file.
- It keeps your token in a curl config file at
  `/run/user/<uid>/herdr-jira/curl-auth.conf`, mode 600, which it sets up with
  `id`, `mkdir`, and `chmod`. The file stays until you log out. If the mod can't
  write the file, it passes the token in curl's arguments instead.
- **Send to agent** runs `sh`, `test`, and `hc`, and starts the agent command
  you configure.

## Open the board

Installing herdr-jira adds no button or menu entry. Herdr rewrites its own
layouts and mods, such as the tab bar and the sidebar, every time it starts, so
a plugin can't add a control to them. You add one yourself.

From a shell, open the board in a new tab:

```sh
herdr-app do tab.new --name Jira --mod jira
```

To open it with a key, add this line to the `global` section of
`~/.config/herdr-app/keys.json`. Each press opens a new tab. Pick another key if
you already use `ctrl-shift-j`.

```json
"ctrl-shift-j": { "command": "tab.new", "args": { "name": "Jira", "mod": "jira" } }
```

<details>
<summary>Add a <b>Jira</b> button to the tab bar</summary>

The button sits next to **Files** and **Changes**. It goes to the space's Jira
tab, and opens one when the space has none. It needs your own copy of Herdr's
tab bar.

1. Copy Herdr's layout and its tab bar. `layout.clone` also switches to the copy.

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
   herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}'
   ```

2. In `~/.config/herdr-app/layouts/my-layout.json`, find the block with
   `"id": "tabs"` and change its `"mod": "tabs"` to `"mod": "my-tabs"`.
3. In `~/.config/herdr-app/mods/my-tabs/main.js`, add these lines to `render`,
   just before its last `return h_flex().size_full()`:

   ```js
   const jiraTab = shown.find(c => panes().some(p => p.tab === c.id && p.mod === "jira"));
   const jiraButton = h_flex().id("open-jira").h(26).px(8).flex_none().items_center().rounded(6)
     .text_size(12).text_color(jiraTab?.active ? t.foreground : t.muted)
     .bg(jiraTab?.active ? t.selected : t.chrome).hover(s => s.bg(t.hover))
     .on_mouse_down("left", stop)
     .on_click(() => jiraTab ? run("tab.select", { id: jiraTab.id }) : run("tab.new", { name: "Jira", mod: "jira" }))
     .child("Jira");
   ```

4. In the same `return`, add `.child(jiraButton)` after the line that adds the
   **Changes** button.
5. Run `herdr-app check ~/.config/herdr-app/mods/my-tabs`.

Herdr doesn't update your copies, and `ctrl-shift-l` switches back to Herdr's
layout. These steps match the tab bar in Herdr 0.1.15.

</details>

## Send an issue to an agent

**Send to agent…** is in the card menu and in the issue overlay. It opens a
dialog where you pick an installed agent, a folder, the issue fields to
include, and any extra instructions. The folder can be typed, browsed, or one of
the last five you used. The dialog starts on the last folder you used for that
Jira site.

**Start agent** opens a new tab, named after the issue, in the Herdr space of
that folder. If no space has that folder, it makes one. The agent runs in your
interactive shell, and its first message is the issue:

1. your configured prompt
2. the issue's key, summary, and link
3. the fields you chose, then the description and comments
4. your extra instructions

The shell stays open when the agent exits. Your focus stays where it is, and a
notification takes you to the agent.

While the agent runs, its card carries a badge with its state: `working`,
`blocked`, `done`, or `idle`. Click the badge to jump to the agent. The mod finds
the agent through the terminal's `herdr-jira.issue=KEY` label.

## Configure

Press ⚙ on the board to edit the settings in a panel. **Save** writes
`~/.config/herdr-jira/config.json` and reloads the board. It refuses to save if
the file changed on disk after you opened the panel. You can also edit the file
yourself. Every key is optional, and these are the defaults:

```json
{
  "credentials": "~/.config/herdr-jira/credentials.json",
  "boards": [],
  "card": ["key", "summary", "assignee", "priority"],
  "detail": ["summary", "status", "assignee", "reporter", "priority", "issuetype", "labels", "created", "updated", "description", "comment"],
  "filters": ["assignee"],
  "agent": {
    "command": ["pi"],
    "prompt": "",
    "folder": "~",
    "context": ["issuetype", "status", "priority", "labels", "description", "comment"]
  }
}
```

| Key | What it sets |
| --- | --- |
| `credentials` | The path to your credentials file. |
| `boards` | The board ids to offer. Empty offers every board of the credentials' `project`. |
| `card` | The fields on each card, in order. |
| `detail` | The fields in the issue overlay, in order. The key and summary always head the overlay, and empty values are skipped. |
| `filters` | The fields you can filter by, in order. May be empty. |
| `agent.command` | The agent program and its arguments. The issue goes last, as the agent's first message. |
| `agent.prompt` | Text put before every issue. |
| `agent.folder` | Where the agent starts until you pick another folder. `~/` works. |
| `agent.context` | The issue fields that go into the agent's first message. |

The fields are `key`, `summary`, `status`, `assignee`, `reporter`, `priority`,
`issuetype`, `labels`, `created`, `updated`, `description`, and `comment`. On a
card, `comment` is the comment count. In the overlay, it is the comment thread,
oldest first. Any other id, such as `customfield_10016`, is fetched from Jira and
shown as plain text. A filter on a list field such as `labels` offers one chip
per value, and cards with no value count as `None`.

In the settings panel, `agent.command` is one line. Whitespace separates the
arguments, quotes keep spaces together as in `pi --model "my model"`, and a
backslash escapes the next character. The agent must accept its first message
as the last argument. pi, claude, codex, and gemini do.

If the config is invalid, the mod shows the problem in place of the board.

## Commands

Run these with `herdr-app do`, or bind them in `keys.json`.

| Command | What it does |
| --- | --- |
| `jira.reload` | Reloads the board. |
| `jira.settings` | Opens the settings panel. |
| `jira.open:KEY` | Opens the issue overlay. |
| `jira.send:KEY` | Opens the send dialog. |
| `jira.send:KEY:now` | Starts the agent at once, with the configured command and context, the last or configured folder, and no extra instructions. |
| `jira.move:KEY:next`, `jira.move:KEY:prev` | Moves the card one column. |
| `jira.filter:FIELD:VALUE` | Toggles a filter chip. |
| `jira.filter` | Clears the filters. |

## Contribute

The mod is TypeScript, bundled with esbuild into the JavaScript Herdr runs.

```sh
devenv shell                # or: direnv allow
scripts/dev-load            # build and hot-load into the running Herdr
npm test                    # contract tests against a local fake Jira
```

[AGENTS.md](AGENTS.md) covers the build, the fake Jira, and live tests.

## License

[MIT](LICENSE)
