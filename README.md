# herdr-jira

Your Jira board, inside [Herdr](https://github.com/topics/herdr).

Pick a sprint and drag its cards between columns. Open an issue without leaving
your terminal. Hand it to a coding agent, and watch the agent work from the card.

> Early release (0.0.x). Expect rough edges, and
> [report them](https://github.com/noahhhx/herdr-jira/issues/new/choose).

## Install

With [herdr-pkg](https://github.com/manastalukdar/herdr-pkg):

```sh
python3 ~/.config/herdr-app/mods/pkg/pkg.py install noahhhx/herdr-jira --yes
```

Then give it your Jira Cloud site, an
[API token](https://id.atlassian.com/manage-profile/security/api-tokens), and a
project key:

```sh
mkdir -p ~/.config/herdr-jira
cat > ~/.config/herdr-jira/credentials.json <<'JSON'
{"site": "https://x.atlassian.net", "email": "you@example.com", "token": "...", "project": "KEY"}
JSON
chmod 600 ~/.config/herdr-jira/credentials.json
```

And open the board:

```sh
herdr-app do tab.new --name Jira --mod jira
```

To open it in one click, add a **Jira** button with an icon to the right end of
Herdr's tab bar, next to **Files** and **Changes**. It goes to the space's Jira
tab, or opens one. Herdr won't let a mod add it, so you edit a copy of the tab
bar:

1. Copy the layout and tab bar, then point the copy's `tabs` block at
   `my-tabs` in `~/.config/herdr-app/layouts/my-layout.json`:

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
   herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}'
   ```

2. Save the Jira icon as `~/.config/herdr-app/mods/my-tabs/jira.svg`, add the
   button to `render` in `mods/my-tabs/main.js`, and run
   `herdr-app check ~/.config/herdr-app/mods/my-tabs`.

The [tab-bar guide](docs/install.md#add-a-jira-button-to-the-tab-bar) has the
icon and the code to paste.

## Learn more

The docs are at <https://noahhhx.github.io/herdr-jira/>, or read them here:

- [Install and open](docs/install.md), by hand, with a key, or from a tab-bar button
- [Use the board](docs/board.md), and drive it with commands
- [Send an issue to an agent](docs/agents.md)
- [Configure](docs/configuration.md) cards, filters, and the agent

Building it yourself? Start with [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
