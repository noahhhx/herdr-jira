# herdr-jira

A [herdr](https://github.com/topics/herdr) plugin for working with Jira so you can skip Jira's web UI.

> Early days: nothing usable yet.

## Develop

The mod is TypeScript, bundled with esbuild into the JavaScript Herdr runs.

```sh
devenv shell                # or: direnv allow
scripts/dev-load            # bundle, type-check, hot-load into the running Herdr
scripts/dev-load --show     # also open a "jira dev" tab and screenshot it
```

Type declarations for Herdr's runtime land in `dist/gpui-kit.d.ts` on the
first `scripts/dev-load`; editors pick them up through `tsconfig.json`.

Agents follow `.agents/skills/herdr-jira-verify/SKILL.md`.

## Testing

```sh
npm test                    # contract test against the local fake Jira
JIRA_LIVE=1 npm test        # read-only subset against a real site
npm run fake                # run the fake on 127.0.0.1:8737 (fake@example.com / fake-token)
scripts/spec-pull           # refresh test/jira-openapi.json from Atlassian
scripts/creds-init          # create an example credentials file
```

`test/fake-jira.mjs` is a stateful fake of the Jira Cloud REST v3 operations
the mod uses, seeded from `test/fixtures/seed.json`. It validates every
response against `test/jira-openapi.json` (the used operations, pruned from
Atlassian's published spec) and answers 500 with the violation if one fails.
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
