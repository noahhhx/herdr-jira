# herdr-jira

A [herdr](https://github.com/topics/herdr) plugin for working with Jira so you can skip Jira's web UI.

A bare board view: pick a board, pick a sprint, see its issues in the board's
columns, and move an issue to another column by dragging its card, or to the neighbouring one with `‹` / `›`. `↻`
reloads. Clicking a card opens an overlay with the issue's details; click outside it, `✕` or Esc closes it,
and "Open in Jira" opens the issue in your browser. The last board and sprint are remembered.
Below the sprints, a filter row has one group of toggle chips per configured filter field (assignee by default):
select values to show only matching cards, with `Clear` to reset. Columns then count `shown / total`.

## Configure

Credentials live in `~/.config/herdr-jira/credentials.json` (`scripts/creds-init`
writes an example; format under Testing). Optional
`~/.config/herdr-jira/config.json`, with these defaults:

```json
{
  "credentials": "~/.config/herdr-jira/credentials.json",
  "boards": [],
  "card": ["key", "summary", "assignee", "priority"],
  "detail": ["summary", "status", "assignee", "reporter", "priority", "issuetype", "labels", "created", "updated", "description", "comment"],
  "filters": ["assignee"]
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

An invalid config shows the problem in the mod instead of the board.

The ⚙ button (or `jira.settings`) opens a settings panel that edits this file:
toggle boards, add, remove and reorder card, detail and filter fields (known ids or a custom
one), and set the credentials path. Save writes the file in place and reloads;
it refuses if the file changed on disk since the panel opened.

Commands (`herdr-app do ...`, or bind them in `keys.json`): `jira.reload`,
`jira.settings`, `jira.open:KEY` (the issue overlay), `jira.move:KEY:next`, `jira.move:KEY:prev`,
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

Type declarations for Herdr's runtime land in `dist/gpui-kit.d.ts` on the
first `scripts/dev-load`; editors pick them up through `tsconfig.json`.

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
