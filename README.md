# Cadora

Your AI project team (PM, design, dev, verify) on your own cheap machines, run from your phone like a group chat. Every "done" comes with evidence.

Status: MVP ready for acceptance (M0–M8). Scope and design: [docs/scope.md](docs/scope.md), [docs/design.md](docs/design.md). Acceptance walkthrough: [docs/acceptance.md](docs/acceptance.md). Plugins: [docs/plugins.md](docs/plugins.md). Frontend rules: [docs/frontend-spec.md](docs/frontend-spec.md), [docs/ui-spec.md](docs/ui-spec.md).

## Install

With Docker (recommended for the server): see [deploy/README.md](deploy/README.md) — `deploy/compose.yaml`, image
`<docker-hub-username>/cadora` for linux/amd64 and linux/arm64. Without Docker:

```sh
sh scripts/release.sh                                   # dist/release/cadora-{linux,darwin}-{amd64,arm64}
# on the server (VPS):
printf 'a long password\n' | cadora user set-password me
cadora service install server --public-url https://cadora.example.com   # systemd (Linux) or launchd (macOS), starts at boot
mkdir -p ~/.cadora/releases && cp dist/release/cadora-darwin-arm64 ~/.cadora/releases/   # binaries other machines download
```

Then, from the Spaces page, make an invite and run the one command it shows on each machine that should do work:

```sh
curl -fsSL https://cadora.example.com/install.sh | sh -s -- space --invite CODE --name mac
```

It downloads the binary from your server, joins, and runs the space as a service. The server listens on port 8740
on every interface (`--addr` or `CADORA_ADDR` changes it, e.g. `127.0.0.1:8740` to keep it to the machine); put HTTPS
in front with your reverse proxy. PM's model (any OpenAI-compatible API) is set in the app under Settings → 模型来源;
until then PM runs on a rule-based mock.

Projects are created in the app (消息 → 新建项目). Each space then checks it can read and push the repository and,
when changes merge through pull requests, that `gh` is logged in; the setup page shows what failed and the command
to fix it. Besides Claude Code, Codex, OpenCode and Antigravity (`agy`, sign in once with `agy` on each space), any coding CLI can be an engine: Settings → 自定义引擎 takes one
shell command (with `{prompt}` / `{prompt_file}` placeholders) and every space that has the program offers it.

## Branches and releases

Task branches squash-merge into `dev`; `main` only moves by a release. To release `dev` to `main`:

```sh
sh scripts/ship.sh v1.2.3   # PR dev → main as a merge commit (never squash), tag v1.2.3 on that merge,
                            # merge main back into dev, append the release to docs/releases.md on dev
```

It needs an authenticated `gh`, refuses to start while `main` has commits that are not in `dev` (merge hotfixes back
first), and can be re-run after a failure. The `v1.2.3` tag publishes the `:1.2.3` / `:latest` image (docker.yml).
Tests: `sh scripts/ship_test.sh`.

## Space cleanup

The space patrols on startup and every 30 seconds by default. Set
`patrolIntervalSeconds` to a positive integer in `<data>/space/config.json` and
restart the space to change the interval. Each pass checks registered processes,
worktrees, local task branches and dependency caches. It logs protected tasks
and posts one summary per affected project as the first cleaned task's bot
(in task ID order). Empty passes stay silent.

The space removes completed worktrees including nested build outputs and local caches.
Failed and canceled tasks stay for `cleanup.retainFailedDays` days (default 3).
Cleanup logs report logical file sizes in `freed_bytes`. Hard links and sparse files can
make the change in free disk space differ from this count.

Runs share npm, pnpm and Yarn caches per repository under `<data>/space/dependencies`.
Set `dependencyCacheBytes` in `<data>/space/config.json` and restart the space to change
the total limit (default 10 GiB, zero evicts all idle data). After runs and on periodic
disk checks the space evicts entire idle stores in order of last use. Active stores
count toward the limit and remain protected until the last user finishes.
Caches outside this directory, including explicit recipe overrides, are unmanaged.

## Run it locally

```sh
sh scripts/build.sh                      # builds web/ and the single binary dist/cadora (needs Go 1.26 and pnpm)
dist/cadora user set-password me         # password on stdin, 12+ characters
dist/cadora server --seed demo           # http://localhost:8740 ; --seed demo loads sample data into an empty data dir
```

Data lives in `~/.cadora` (or `--data DIR`, or `CADORA_DATA`): one SQLite file `control.db` plus prototype files. `dist/cadora backup FILE` writes a consistent copy while the server runs. Before upgrading an existing database's schema, startup also writes `control.db.v<N>-<time>.bak` next to it and checks the copy (integrity and version); if the copy fails, the upgrade does not start.

## Usage per completed task

Run `cadora usage --project demo --days 7` on the server. Omit `--days` for all history.
The window selects tasks by completion time. Each row includes every run that started, even earlier failures,
and sums runtime in seconds. Cached reads are part of input. A dash means the full price is unavailable,
so the task is excluded from average cost. The ledger records missing model prices as zero.

The cache hit rate is cached reads divided by input. Rework counts input plus output from the first
redispatch after a rejection through completion, divided by all tokens for the listed tasks.
PM calls have no task ID, so their share uses all project tokens recorded during the window.

## Develop

```sh
go test ./...
cd web && pnpm dev                       # proxies /api to a local `cadora server` (CADORA_API to change)
VITE_DATA=mock pnpm build                # standalone demo on mock data, no server needed
node scripts/gen-demo-seed.mjs           # after editing web/src/mock/data.ts: regenerate the server's demo seed
```

Browser checks (with `pnpm preview --port 4917` or a running server): `web/e2e/screens.mjs`, `web/e2e/flow.mjs` (mock build), `web/e2e/real.mjs` (real server with the demo seed), `web/e2e/knowledge.mjs` (knowledge proposal through merge, real space), `web/e2e/pwa.mjs` (installable, offline shell), `web/e2e/onboarding.mjs` (new project, access checks, custom engine, bot, delete a space; empty server with one running space), `web/e2e/slots.mjs` (change a space's slots).
