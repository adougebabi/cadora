# Contributing to Cadora

Thanks for helping. This page covers the development setup, how branches and releases work, and what a pull request
needs to land.

## Development setup

You need Go 1.26, Node 24 and pnpm (the version is pinned in `web/package.json`).

```sh
sh scripts/build.sh                      # builds web/ and the single binary dist/cadora
dist/cadora user set-password me         # password on stdin, 12+ characters
dist/cadora server --seed demo           # http://localhost:8740 with sample data
```

Day to day:

```sh
go test ./...
cd web && pnpm dev                       # proxies /api to a local `cadora server` (CADORA_API to change)
VITE_DATA=mock pnpm build                # standalone demo on mock data, no server needed
node scripts/gen-demo-seed.mjs           # after editing web/src/mock/data.ts: regenerate the server's demo seed
```

Browser checks (with `pnpm preview --port 4917` or a running server): `web/e2e/screens.mjs`, `web/e2e/flow.mjs`
(mock build), `web/e2e/real.mjs` (real server with the demo seed), `web/e2e/knowledge.mjs` (knowledge proposal
through merge, real space), `web/e2e/pwa.mjs` (installable, offline shell), `web/e2e/onboarding.mjs` (new project,
access checks, custom engine, bot, delete a space; empty server with one running space), `web/e2e/slots.mjs` (change
a space's slots).

### Layout

| Path | What |
|---|---|
| `cmd/cadora` | The single binary: `server`, `space`, `user`, `backup`, `usage`, `service`, … |
| `internal/store` | SQLite schema, migrations and all state |
| `internal/api` | HTTP API for the web app and the space protocol |
| `internal/pm` | The PM bot: dispatch, reporting, project memory |
| `internal/space` | What runs on a space: worktrees, engines, verify, merge |
| `internal/engine`, `internal/plugin` | Built-in engines and the plugin protocol |
| `web/` | React + Vite PWA; `web/e2e/` browser checks |
| `.cadora/` | This repository's own project knowledge (Cadora builds Cadora) |
| `docs/` | Scope, design, specs; [docs/design.md](docs/design.md) is the map |

## Branches and channels

Two long-lived branches, each a release channel:

```
 feature/fix branch ──PR (squash)──▶ dev ──scripts/ship.sh──▶ main ──tag vX.Y.Z──▶ stable
                                      │                         ▲
                                      └──▶ :dev image           └── hotfix PR (rare)
```

| Branch | Channel | Docker tags | Moves by |
|---|---|---|---|
| `dev` | Development | `dev`, `dev-<sha>` | Squash-merged pull requests, one commit per change |
| `main` | Stable | `X.Y.Z`, `X.Y`, `latest` | Releases from `dev` (merge commits), and hotfixes |

- **Open pull requests against `dev`.** Every merged PR publishes a new `:dev` image.
- `main` only moves by a release or a hotfix. A `vX.Y.Z` tag on `main` publishes the stable image.
- `main` is always an ancestor of `dev`: everything on `main` is already on `dev`.
- Both branches are protected: changes land only through pull requests, CI must pass, the branch must be up to
  date, and admins are not exempt.

### Pull requests

1. Branch from the latest `dev`, e.g. `fix/merge-loop` or `feat/bot-pool`.
2. Keep one change per PR. It lands as **one squashed commit** on `dev`, titled with the PR title, so make the title
   a good commit subject: `fix: …`, `feat(spaces): …`, `docs: …`, `ci: …`, `chore: …`. Tasks that Cadora itself
   runs on this repository land as `T-123: <title>`.
3. CI must pass on the PR: format, vet, Go tests, cross-compile, web type-check and builds, migration check, and the
   Docker image build when the image inputs change. After the merge, `dev` publishes without running CI again: the
   squashed commit has exactly the tree the PR tested.
4. If `dev` moves while your PR waits, update the branch (merge `dev` in) and let CI run again.

Rules that CI or review enforce:

- **Published migrations are append-only.** Never edit a migration that is on `dev`; add a new one
  (`scripts/check-migrations.sh`).
- **Spaces update themselves.** Nothing to bump: the space build id follows the source of the packages listed in
  `internal/spacebuild`. A test fails when the space starts to use a package that is not on either of its lists.
- **No task artifacts in git.** Screenshots, `.patch` files and check scripts go in the task's attachments or stay
  local; `artifacts/` is ignored, and the merge check rejects changes under it.
- Keep `gofmt` clean and the web build free of type errors.

## Releasing (maintainers)

```sh
sh scripts/ship.sh v1.2.3
```

It needs an authenticated `gh` with admin rights, and:

1. opens (or reuses) the PR `dev` → `main` and lands it as a **merge commit**, never squashed, so every commit on
   `dev` keeps its place in `main`'s history;
2. tags the merge commit `v1.2.3` (annotated) and creates the GitHub release; the tag triggers the full CI once more
   and then publishes `:1.2.3`, `:1.2` and `:latest` for linux/amd64 and linux/arm64, with SBOM and provenance;
3. merges `main` back into `dev` through a PR (`release/v1.2.3-back`, merge commit) and records the release in
   [docs/releases.md](docs/releases.md).

It refuses to start while `main` has commits that are not on `dev`, and it can be re-run after any failure: an open
release PR is reused, and a tagged release whose back-merge did not land resumes there. Tests: `sh scripts/ship_test.sh`.

Versioning follows [SemVer](https://semver.org): while the major version is 0, a minor bump may break things; say so
in the release notes.

### Hotfixes

For a fix the stable channel cannot wait for:

1. Branch from `main` (`hotfix/…`), open a PR **into `main`**, and land it once CI passes.
2. Tag the result on `main`: `git tag -a v1.2.4 -m "Release v1.2.4" origin/main && git push origin v1.2.4`.
3. Merge `main` back into `dev` right away: branch from `dev`, `git merge origin/main`, open a PR into `dev` and land
   it with **Create a merge commit** (not squash). `ship.sh` refuses to release until this is done.

If the fix is already on `dev`, cherry-pick it onto the hotfix branch instead of writing it twice.

### Repository settings

- Secrets: `DOCKER_HUB_USERNAME`, `DOCKER_HUB_ACCESS_TOKEN` (a Docker Hub access token with Read & Write).
- Branch protection on `dev` and `main`: require the checks *Go (format, vet, tests)*, *Web (type-check, build, demo
  build)* and *Docker image builds*; require branches to be up to date; include administrators.

## Reporting bugs and security issues

Open an issue with what you did, what you expected and what happened, plus the server version (`cadora --version`)
and logs if you have them. Security issues: see [SECURITY.md](SECURITY.md) — please do not open a public issue.

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
