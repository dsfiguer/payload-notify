# Contributing

## Prerequisites

Node 26 LTS and pnpm 12.

## Setup

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the dev app in `dev/` on the port in `PORT`, or 3000 if it is not set. Open it at `http://payload-notify.localhost:<port>`, not `http://localhost:<port>`: cookies ignore ports, so two Payload apps on plain `localhost` log each other out.

In the plugin workspace, start it with `scripts/dev.sh payload-notify` instead. It picks a free port in the session's block and prints the URL to open.

## Tests

```sh
pnpm lint
pnpm typecheck
pnpm test:int
pnpm test:e2e
```

`pnpm test:e2e` needs Chromium: `pnpm exec playwright install chromium`.

## Compatibility matrix

`matrix.json` lists the Payload versions the plugin is tested against, each with the Next.js and React versions it needs. To run the integration tests against one of them:

```sh
scripts/compat.sh 3.49.0
```

`scripts/compat.sh --list` prints every version at or above the peer floor. Add `--db mongodb` or `--db postgres` to test another database. `scripts/fresh-install.sh <payload-version>` scaffolds a new Payload app, installs the packed plugin and starts it.

## Pull requests

Use a Conventional Commits title, for example `fix(admin): handle an empty list`. CI rejects other titles. PRs are squash-merged, so the title becomes the commit message.

## Releases

The release workflow reads the version from `package.json` and the release notes from the matching `CHANGELOG.md` section. The heading must be `## 0.1.0`, `## v0.1.0` or `## [0.1.0]`, optionally followed by a date. The workflow does nothing while the version is `0.0.0`.
