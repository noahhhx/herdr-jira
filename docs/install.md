# Install and open herdr-jira

You need the Herdr desktop app, `curl`, and a Jira Cloud site with an API token.
herdr-jira is tested on Herdr 0.1.15 on Linux.

Install it with [herdr-pkg](https://github.com/manastalukdar/herdr-pkg), which
also handles updates:

```sh
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --yes
# or stay on one release:
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --ref v0.0.3 --yes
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

## What it runs on your machine

- It talks to your Jira site through `curl`.
- It reads your credentials and `~/.config/herdr-jira/config.json`. The settings
  panel writes that config file.
- It keeps your token in a curl config file at
  `/run/user/<uid>/herdr-jira/curl-auth.conf`, mode 600, which it sets up with
  `id`, `mkdir`, and `chmod`. The file stays until you log out. If the mod can't
  write the file, it passes the token in curl's arguments instead.
- **Send to agent** runs `sh`, `test`, and `hc`, and starts the agent command
  you configure.
- It checks for updates with `curl` against `github.com` and, when you
  click **Update**, against `raw.githubusercontent.com`. The update runs
  `mktemp`, `chmod`, `test`, `cat`, `mv`, and `rm` in the mod's folder. See
  [Updates](#updates).

## Updates

The mod checks GitHub for a newer release when it loads and every six hours
after, and caches the answer. When one exists, Herdr shows a toast once per
release, and a **⬆ Update to vX.Y.Z** button appears next to ⚙. Click either
to update.

The update downloads `mod.json` and `main.js` from the release tag into
temporary files in the mod's folder, then moves them over the installed files.
Herdr reloads the mod when `main.js` changes. If a download fails, the button
becomes **⬆ Retry update** and a toast gives the reason. The installed files
equal the tagged commit exactly, so a package manager such as herdr-pkg keeps
working.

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

## Add a Jira button to the tab bar

The button sits at the right end of the tab bar, next to **Files** and
**Changes**, and shows a Jira icon like theirs. It goes to the space's Jira
tab, and opens one when the space has none. It needs your own copy of Herdr's
tab bar.

1. Copy Herdr's layout and its tab bar. `layout.clone` also switches to the copy.

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
   herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}'
   ```

2. In `~/.config/herdr-app/layouts/my-layout.json`, find the block with
   `"id": "tabs"` and change its `"mod": "tabs"` to `"mod": "my-tabs"`.
3. Save the icon next to your tab bar. It draws in the button's text colour,
   so it follows your theme.

   ```sh
   cat > ~/.config/herdr-app/mods/my-tabs/jira.svg <<'SVG'
   <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.75" y="1.75" width="12.5" height="12.5" rx="2.5"/><path d="M5.5 4.75v6.5M8 4.75v3.5M10.5 4.75v5"/></svg>
   SVG
   ```

4. In `~/.config/herdr-app/mods/my-tabs/main.js`, add these lines to `render`,
   just before its last `return h_flex().size_full()`:

   ```js
   const jiraTab = shown.find(c => panes().some(p => p.tab === c.id && p.mod === "jira"));
   const jiraButton = h_flex().id("open-jira").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
     .text_size(12).text_color(jiraTab?.active ? t.foreground : t.muted)
     .bg(jiraTab?.active ? t.selected : t.chrome).hover(s => s.bg(t.hover))
     .on_mouse_down("left", stop)
     .on_click(() => jiraTab ? run("tab.select", { id: jiraTab.id }) : run("tab.new", { name: "Jira", mod: "jira" }))
     .child(svg("mods/my-tabs/jira.svg").size(14)).child("Jira");
   ```

   To show only the icon, drop `.child("Jira")`.

5. In the same `return`, add `.child(jiraButton)` after the line that adds the
   **Changes** button.
6. Run `herdr-app check ~/.config/herdr-app/mods/my-tabs`.

Herdr doesn't update your copies, and `ctrl-shift-l` switches back to Herdr's
layout. These steps match the tab bar in Herdr 0.1.15 through 0.1.21.
