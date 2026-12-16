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

To open it from a Jira button in the tab bar, see
[Add a Jira button](docs/install.md#add-a-jira-button-to-the-tab-bar).

## Learn more

The docs are at <https://noahhhx.github.io/herdr-jira/>, or read them here:

- [Install and open](docs/install.md), by hand, with a key, or from a tab-bar button
- [Use the board](docs/board.md), and drive it with commands
- [Send an issue to an agent](docs/agents.md)
- [Configure](docs/configuration.md) cards, filters, and the agent

Building it yourself? Start with [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
