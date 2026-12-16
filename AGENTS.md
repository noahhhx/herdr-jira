# herdr-jira for agents

herdr-jira is a Herdr app mod written in TypeScript. `build.mjs` bundles
`src/main.ts` with esbuild into `mods/jira/main.js`, the JavaScript Herdr runs.
The README and `docs/` are for people. Keep build, test, and agent rules here.

## Verify every change

Follow `.agents/skills/herdr-jira-verify/SKILL.md` after any change to `src/`.
It builds the mod, hot-loads it into the running Herdr, and screenshots it.

```sh
devenv shell                # or: direnv allow
scripts/dev-load            # bundle, type-check, hot-load into the running Herdr
scripts/dev-load --show     # also open a "jira dev" tab and screenshot it
scripts/dev-load --fake     # point the mod at the fake Jira (npm run fake) instead of your config
```

`--fake` installs a `dev.json` and a fake credentials file next to the mod's
`main.js`. The mod reads `dev.json` before `config.json`. A plain `dev-load`
removes it.

## Commit the build

`npm run build` writes the mod to `mods/jira/`. That folder is committed so
installers can copy it as-is. Commit the rebuilt `mods/jira/` with every change
to `src/`. CI fails when it is stale (`scripts/check-built`).

The first `scripts/dev-load` writes type declarations for Herdr's runtime to
`mods/jira/gpui-kit.d.ts`. The file is gitignored, and editors find it through
`tsconfig.json`. Screenshots go to `dist/`, which is also gitignored.

## Docs

The site is MkDocs Material over `docs/`, versioned with mike on GitHub Pages.
`devenv shell` installs `requirements-docs.txt`, which CI installs too.

```sh
mkdocs serve                # live preview on http://127.0.0.1:8000
mkdocs build --strict       # what pull requests run; must have no warnings
scripts/docs-lock           # regenerate hashed requirements-docs.lock after editing requirements-docs.txt
scripts/docs-shots          # regenerate docs/img/*.png; needs the running Herdr
```

`scripts/docs-shots` points the mod at the fake Jira, shoots it in a temporary
"jira docs" tab, crops to the Jira pane, and restores your config and tab. Look
at the images before committing: none may show a home path or host name.

A push to `main` deploys the `dev` version. A `v*` tag deploys its own
version (v0.1.3 is `0.1.3`) with the aliases `0.1` and `latest`, and hides
the older `0.1.x` versions from the version menu while keeping their URLs.
To redeploy a tag, run the docs workflow by hand:
`gh workflow run docs.yml -f tag=v0.1.3`. Every deploy writes the `gh-pages`
branch. Never build or deploy to `gh-pages` locally.

## Test

```sh
npm test                    # contract test against the local fake Jira
JIRA_LIVE=1 npm test        # read-only subset against a real site
npm run fake                # run the fake on 127.0.0.1:8737 (fake@example.com / fake-token)
scripts/spec-pull           # refresh test/jira-openapi.json and test/jira-agile-openapi.json from Atlassian
scripts/creds-init          # create an example credentials file
```

`test/fake-jira.mjs` is a stateful fake of the Jira Cloud REST v3 operations
the mod uses, including the Jira Software agile board, sprint, and issue
endpoints. It starts from `test/fixtures/seed.json`. It validates every
response against `test/jira-openapi.json` and `test/jira-agile-openapi.json`,
which hold the used operations pruned from Atlassian's published specs. A
response that fails validation becomes a 500 that names the violation.

- `POST /__fake/reset` restores the seed.
- `POST /__fake/fault` with `{"status": 429, "count": 2, "path": "/rest/api/3/search"}`
  fails the next two matching requests.

Live runs read `~/.config/herdr-jira/credentials.json`, or the path in
`HERDR_JIRA_CREDENTIALS`. The file must not be group- or world-readable.
Without it, live tests skip. Live runs only read, and they bound every JQL to
the credentials' `project`.
