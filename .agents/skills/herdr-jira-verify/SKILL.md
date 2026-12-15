---
name: herdr-jira-verify
description: Build herdr-jira, hot-load it into the Herdr window running on this machine, and verify it renders. Use after any change to src/, before reporting a herdr-jira change as done, or when asked to load, show, or screenshot the Jira mod.
---

# Verify herdr-jira in the live Herdr window

herdr-jira is a Herdr app mod written in TypeScript. Herdr only runs
JavaScript, so `build.mjs` bundles `src/main.ts` with esbuild into
`mods/jira/main.js`, the committed mod folder. Herdr's built-in modules (`gpui-kit`, `gpui-base`,
`herdr`, ...) stay imports, because the runtime provides them.
`scripts/dev-load` installs `mods/jira/` into `~/.config/herdr-app/mods/jira`
(or `$HERDR_APP_HOME/mods/jira`), and the running app hot-reloads it. The
script enters the devenv shell itself when `npm` or `node_modules` is
missing.

## Doctor

Run `herdr-app status` first. It must print JSON with `"errors": []`. If
it fails, no Herdr window is running: stop and tell the person, because
you must not start or restart it yourself.

## Loop

1. Run `scripts/dev-load`. It bundles, runs `herdr-app check mods/jira` (which
   also writes the gitignored `mods/jira/gpui-kit.d.ts` and `jsconfig.json`,
   the type declarations of the running app), type-checks with `tsc`,
   installs, checks the installed copy, and fails if `herdr-app status`
   lists errors. A passing check only proves the first render, not async
   work.
2. Run `scripts/dev-load --show` to prove the real behavior. It opens or
   reuses a tab named `jira dev`, waits 3 seconds, and saves the window to
   `dist/jira-shot.png`. Look at that image. The Jira pane is the main
   area right of the sidebar. Shrink or crop it with `magick` before
   reading it, because the full frame is large (about 2800x1800):
   `magick dist/jira-shot.png -resize 50% dist/jira-half.png` for the
   whole window, or `-crop` for one region. The pane must show the
   expected content, not an error or a stuck loading state.

Without `--fake` the mod uses the person's real config and Jira site. To
verify against known data instead, start the fake first and add `--fake`:

```sh
node test/fake-jira.mjs & fake=$!   # 127.0.0.1:8737, seeded from test/fixtures/seed.json
scripts/dev-load --fake --show      # board DEMO Scrum: DEMO-1..DEMO-5 across 4 columns
```

The fake is stateful; `curl -X POST 127.0.0.1:8737/__fake/reset` restores
the seed. When done, run a plain `scripts/dev-load` to remove `dev.json`
and point the installed mod back at the person's config, then stop the
fake you started (`kill $fake`; never kill by name).

Report what the screenshot showed. Never report "it loaded" from a passing
check alone. Screenshots stay in `dist/` (gitignored).

## Features

To prove a feature, not just that the board renders, follow its recipe in
`features/README.md`. The recipes drive the mod against the fake with
`scripts/dev-drive NAME [COMMAND...]`, which saves
`dist/verify/NAME-small.png` and restores your config and tab on exit.

## Rules

- In herdr-app 0.1.15 through 0.1.21 a mod's `fetch` is refused for every
  URL ("is not granted; add it to capabilities.network.hosts or
  capabilities.network.http"), whatever `mod.json` declares, although Herdr's AGENTS.md says network access is unrestricted.
  `exec("curl", ...)` from `herdr` works, including to the local fake on
  127.0.0.1:8737. Recheck `fetch` after a Herdr upgrade.
- Herdr's `fetch` is not the web standard one. It returns
  `{status, ok, url, text(), json()}`, with no `Headers` or `Response`.
  Read `mods/jira/gpui-kit.d.ts` for the real runtime surface.
- Herdr freezes `Object.prototype`, so assigning a property it already
  has (`o.toString = …`, or `Object.assign` with a `toString`) throws
  `'toString' is read-only`. Effect 4 fails this way at load time. Before
  adding an npm dependency, bundle it and run `herdr-app check` on it.
  Class methods and object literals are fine.
- Don't use `setTimeout`: Herdr's docs say it is unsupported (a global of
  that name exists, but don't rely on it). Use `cx.timer`.
- `fs/promises` `mkdir` outside Herdr's granted roots is refused, so
  creating `~/.config/herdr-jira` goes through `exec("mkdir", ...)`.
- Herdr's `theme()` is loosely typed. Use `theme()` from `src/theme.ts`.
- `--show` changes what the person sees, because it selects the `jira dev`
  tab. Use it only when this skill applies. dev-load prints
  `tab: <id> (new)` or `tab: <id> (reused)`. When you're done, close a
  `new` tab with `herdr-app do tab.close --id <id>`. Leave a `reused`
  tab open, because it belongs to someone else.
- Never restart, signal or stop the person's `herdr-app` or herdr-core.
  Never automate the pointer or keys on their display.
- Never edit the shipped mods, `AGENTS.md`, or the `.d.ts` files in
  `~/.config/herdr-app`. Only `mods/jira` belongs to this repo.
- If a mod error appears, `herdr-app status` holds the message. A broken
  save keeps the old version running, so a screen that still works is not
  proof that the edit worked.
- API reference: `~/.config/herdr-app/AGENTS.md` (the Mods section) and
  `mods/jira/gpui-kit.d.ts`. `herdr-app --skill` covers driving the window.
