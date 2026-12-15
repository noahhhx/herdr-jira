# Development info

With `development` in the config's `card` list, each card that has commits,
branches, or pull requests in Jira's Development panel shows a badge such as
`⑂ 1 PR merged · 11 commits`. With `development` in `detail`, the issue overlay
has a Development section listing each pull request and branch.

## Sub-features

- `development-badge` shows the badge on cards, filled in after the board renders.
- `development-detail` lists pull requests (status, `source → destination`, repo) and branches in the overlay.
- `development-open` opens a pull request or branch in the browser when clicked.

## How to get to it (user POV)

- Add `development` to `card` and `detail` in settings (or the config file).
- Open a card to see the section.

## Driving it with dev-drive

Preconditions:

- Baseline from `README.md`.
- `development` is off by default, so give dev-drive a config:
  `export HERDR_JIRA_DEV_CONFIG='{"card":["key","summary","assignee","development"],"detail":["summary","status","development"]}'`
  (`scripts/dev-load --fake` merges it into `dev.json`).

- **Badge.** Run `scripts/dev-drive dev-board`. DEMO-1 shows
  `⑂ 1 PR merged · 11 commits`, DEMO-2 shows `⑂ 1 PR open · 2 commits`, and
  the other cards show no development line.
- **Section.** Run `scripts/dev-drive dev-open jira.open:DEMO-1`. The overlay
  has a `DEVELOPMENT` section with the pull request `Add CI workflow`, a
  `merged` pill, `feature/DEMO-1-ci → main · app`, and the branch
  `feature/DEMO-1-ci`. Opening DEMO-3 shows `No development info`.
- **Proof.** `dist/verify/dev-board-small.png`, `dist/verify/dev-open-small.png`.

## Gotchas

- Clicking a row to open it has no command, so it is not agent-drivable.
- The fake returns `{}` for `customfield_10000` on issues without development
  info, so the mod makes no summary request for them; search returns null, which
  means unknown, so the mod asks.
- The dev-status endpoints are undocumented and not in the OpenAPI specs, so the
  fake does not validate them.
