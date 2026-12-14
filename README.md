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

## License

[MIT](LICENSE)
