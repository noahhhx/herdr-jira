# herdr-jira

A [herdr](https://github.com/topics/herdr) plugin for working with Jira so you can skip Jira's web UI.

A bare board view: pick a board, pick a sprint, see its issues in the board's
columns, and move an issue to another column by dragging its card, or to the neighbouring one with `‹` / `›`. `↻`
reloads, and "⚑ Report issue" opens a new GitHub issue. Clicking a card opens an overlay with the issue's details; click outside it, `✕` or Esc closes it,
and "Open in Jira" opens the issue in your browser. The last board and sprint are remembered.
Right-click a card for a menu (open details, send to agent, show agent, open in Jira).
Below the sprints, a filter row has one group of toggle chips per configured filter field (assignee by default):
select values to show only matching cards, with `Clear` to reset. Columns then count `shown / total`.

## Install

Requires the Herdr desktop app (tested on 0.1.15, on Linux), `curl`, and a Jira Cloud site
with an API token. This is an early release (0.0.x): expect rough edges.

With [herdr-pkg](https://github.com/manastalukdar/herdr-pkg), which also handles
updates:

```sh
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --yes
# or stay on one release:
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --ref v0.0.1 --yes
```

By hand: copy `mods/jira/` from this repo (or the `jira/` folder in a
[release](https://github.com/noahhhx/herdr-jira/releases) zip) to
`~/.config/herdr-app/mods/jira/`, then run `herdr-app check ~/.config/herdr-app/mods/jira`.

Then create `~/.config/herdr-jira/credentials.json` with an
[API token](https://id.atlassian.com/manage-profile/security/api-tokens) and the
project key whose boards you want, and make it readable only by you:

```sh
mkdir -p ~/.config/herdr-jira
cat > ~/.config/herdr-jira/credentials.json <<'JSON'
{"site": "https://x.atlassian.net", "email": "you@example.com", "token": "...", "project": "KEY"}
JSON
chmod 600 ~/.config/herdr-jira/credentials.json
```

To open the board, see [Open the board](#open-the-board). Optional settings are
under [Configure](#configure).

What the mod does on your machine:

- It reaches your Jira site by running `curl`. It reads your credentials and
  `~/.config/herdr-jira/config.json`, and the settings panel writes that config file.
- It keeps your token in a curl config file at `/run/user/<uid>/herdr-jira/curl-auth.conf`
  (mode 600), set up with `id`, `mkdir` and `chmod`. The file stays until you log out.
  If it can't write the file, it passes the token in curl's arguments instead.
- "Send to agent" runs `sh`, `test` and `hc`, and starts the agent command you configure.

## Open the board

Installing herdr-jira adds no button or menu entry. Herdr rewrites its own layouts
and mods, such as the tab bar and the sidebar, every time it starts. A plugin can't
add a control to them, so you add one yourself.

From a shell, open the board in a new tab:

```sh
herdr-app do tab.new --name Jira --mod jira
```

To open it with a key, add this line to the `global` section of
`~/.config/herdr-app/keys.json`. Pick another key if you already use `ctrl-shift-j`.
Each press opens a new tab.

```json
"ctrl-shift-j": { "command": "tab.new", "args": { "name": "Jira", "mod": "jira" } }
```

To get a **Jira** button in the tab bar, next to **Files** and **Changes**, use your own
copy of the tab bar. The button goes to the space's Jira tab, and opens one when the
space has none.

1. Copy Herdr's layout and its tab bar. `layout.clone` also switches to the copy.

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
   herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}'
   ```

2. In `~/.config/herdr-app/layouts/my-layout.json`, find the block with `"id": "tabs"`
   and change its `"mod": "tabs"` to `"mod": "my-tabs"`.
3. In `~/.config/herdr-app/mods/my-tabs/main.js`, add these lines to `render`, just
   before its last `return h_flex().size_full()`:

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

Your copies are yours. Herdr doesn't update them, and `ctrl-shift-l` switches back to
Herdr's layout. These steps match the tab bar in Herdr 0.1.15.

## Configure

Credentials live in `~/.config/herdr-jira/credentials.json` (format under [Install](#install); `scripts/creds-init`
in a clone writes an example). Optional
`~/.config/herdr-jira/config.json`, with these defaults:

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

- `boards`: board ids to offer; empty means every board of the credentials' `project`.
- `card`: the fields shown on each card, in order. Known ids: `key`, `summary`,
  `status`, `assignee`, `reporter`, `priority`, `issuetype`, `labels`, `created`,
  `updated`, `description`, `comment` (the comment count). Any other id, such as `customfield_10016`, is
  requested from Jira and shown generically.
- `detail`: the fields shown in the issue overlay, in order, from the same ids.
  `description` is rendered from Atlassian Document Format to plain text, and
  `comment` as the issue's comment thread, oldest first.
  Key and summary are always in the overlay's header. Empty values are skipped.
- `filters`: the fields the board can be filtered by, in order, from the same ids (may be empty).
  Array fields such as `labels` offer one chip per element; cards with no value count as `None`.

- `agent`: how "Send to agent" starts a coding agent (see below). `command` is the program and
  its arguments (a non-empty list; the task is appended as the last argument, which `pi` and
  `claude` take as the first message), `prompt` is text put before every task, `folder` is where the agent
  starts until you pick another in the dialog (`~/` works), and `context` lists the issue fields that go
  into the task, from the same ids as `card`.

An invalid config shows the problem in the mod instead of the board.

The ⚙ button (or `jira.settings`) opens a settings panel that edits this file:
toggle boards, add, remove and reorder card, detail and filter fields (known ids or a custom
one), set the credentials path, and set the agent command, prompt, folder and context. Save writes the file in place and reloads;
it refuses if the file changed on disk since the panel opened.

## Send to agent

"Send to agent…" (the card menu, or the button in the issue overlay) opens a dialog: pick an installed
agent, a folder (typed, browsed, or one of the last five), which fields to include, and any extra
instructions. "Start agent" then opens a new tab, named after the issue, in the Herdr space of that folder
(a new space if there is none) and runs the agent there, in your interactive shell, with the issue as its first
message: your prompt, the issue's key, summary and link, the chosen fields, the description and comments,
then the extra instructions. The shell stays open when the agent exits. Your focus is not moved; a
notification takes you to the agent.

The terminal is labeled `herdr-jira.issue=KEY`, so while it is live the board shows its state
(`working`, `blocked`, `done`, `idle`) as a badge on the card and in the overlay; clicking the badge focuses the agent.
The last folder used per site is remembered.

The agent command (Settings, or `agent.command` in the config) is split like a shell would: whitespace separates
arguments, single or double quotes keep spaces together (`pi --model "my model"`), and a backslash escapes the
next character. The issue is passed as the command's final argument, so the command must accept its first
message that way (pi, claude, codex and gemini do).

Commands (`herdr-app do ...`, or bind them in `keys.json`): `jira.reload`,
`jira.settings`, `jira.open:KEY` (the issue overlay), `jira.send:KEY` (the send dialog),
`jira.send:KEY:now` (start the agent at once with the configured command, the remembered or configured folder,
the configured context and no extra instructions), `jira.move:KEY:next`, `jira.move:KEY:prev`,
`jira.filter:FIELD:VALUE` (toggle a filter chip) and `jira.filter` (clear filters).

## Develop

The mod is TypeScript, bundled with esbuild into the JavaScript Herdr runs.

```sh
devenv shell                # or: direnv allow
scripts/dev-load            # bundle, type-check, hot-load into the running Herdr
scripts/dev-load --show     # also open a "jira dev" tab and screenshot it
scripts/dev-load --fake     # point the mod at the fake Jira (npm run fake) instead of your config
```

`--fake` installs a `dev.json` (and a fake credentials file) next to the
mod's `main.js`; the mod reads it before `config.json`. A plain `dev-load`
removes it.

`npm run build` writes the mod to `mods/jira/`, which is committed so installers
can copy it as-is. Commit the rebuilt `mods/jira/` with every change to `src/`;
CI fails when it is stale.

Type declarations for Herdr's runtime land in `mods/jira/gpui-kit.d.ts`
(gitignored) on the first `scripts/dev-load`; editors pick them up through
`tsconfig.json`. Screenshots go to `dist/`, also gitignored.

Agents follow `.agents/skills/herdr-jira-verify/SKILL.md`.

## Testing

```sh
npm test                    # contract test against the local fake Jira
JIRA_LIVE=1 npm test        # read-only subset against a real site
npm run fake                # run the fake on 127.0.0.1:8737 (fake@example.com / fake-token)
scripts/spec-pull           # refresh test/jira-openapi.json and test/jira-agile-openapi.json from Atlassian
scripts/creds-init          # create an example credentials file
```

`test/fake-jira.mjs` is a stateful fake of the Jira Cloud REST v3 operations
the mod uses (including the Jira Software agile board, sprint and issue
endpoints), seeded from `test/fixtures/seed.json`. It validates every
response against `test/jira-openapi.json` and `test/jira-agile-openapi.json`
(the used operations, pruned from Atlassian's published specs) and answers 500 with the violation if one fails.
`POST /__fake/reset` restores the seed. `POST /__fake/fault` with
`{"status": 429, "count": 2, "path": "/rest/api/3/search"}` fails the next
matching requests.

Live runs read `~/.config/herdr-jira/credentials.json` (override with
`HERDR_JIRA_CREDENTIALS`):

```json
{"site": "https://x.atlassian.net", "email": "...", "token": "...", "project": "KEY"}
```

The file must not be group- or world-readable. Without it, live tests skip.
Live runs only read, and bound every JQL to `project`.

## License

[MIT](LICENSE)
