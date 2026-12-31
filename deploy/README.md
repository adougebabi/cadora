# Deploy

[中文](README.zh-CN.md)

## Docker (recommended)

Image: `adoumibaba/cadora`, linux/amd64 and linux/arm64.

| Tag | Channel |
|---|---|
| `0.1.0`, `0.1` | Stable release. Use a pinned version in production. |
| `latest` | The newest stable release |
| `dev`, `dev-<commit>` | Development: the newest work merged into the `dev` branch. For trying things; not guaranteed stable. |

```sh
mkdir cadora && cd cadora
curl -fsSLO https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/.env.example -o .env
vi .env                                   # CADORA_IMAGE, CADORA_PUBLIC_URL
docker compose up -d
printf '%s\n' 'a long password' | docker compose exec -T cadora cadora user set-password me
```

- **Port and HTTPS.** The container publishes port 8740 on every host interface, so a reverse proxy can reach it
  whether it runs on the host, in another container or on another machine. Add a site in your proxy that points
  there (it must allow long-lived connections); the proxy does HTTPS.
  - If the proxy also runs in Docker, put both containers on one network, point the proxy at `cadora:8740`, and set
    `CADORA_BIND=127.0.0.1` so the plain-HTTP port is not exposed.
  - Ports published by Docker bypass ufw. To keep 8740 off the internet, use `CADORA_BIND=127.0.0.1` as above or
    your cloud provider's security group.
- **Model.** PM's model is an API engine instance (Anthropic or OpenAI-compatible), added in the app under
  Settings → 引擎 → API 引擎 and picked on each project's PM bot card; changes apply at once without a restart.
  `CADORA_PROVIDER_*` variables from an older `.env`, and the old「设置 → 模型来源」settings, become an API engine
  instance on first start and every PM uses it; the variables can be removed afterwards.
- **Data** lives in the `cadora-data` volume (one SQLite file and prototype files). Backup:
  `docker compose exec cadora cadora backup /data/backup.db`, then copy it out of the volume. Before a schema upgrade,
  startup writes and checks `control.db.v<old version>-<time>.bak` next to the database and does not upgrade if the
  check fails; delete it by hand once the upgrade looks good.
- **Upgrade:** change the version in `.env`, then `docker compose pull && docker compose up -d`.
- **Spaces.** The image carries the Linux and macOS binaries, so the join command on the Spaces page
  (`curl …/install.sh | sh -s -- space …`) works as is, including on a Mac. Spaces themselves do not run in a
  container: they use the machine's git, coding CLIs and browser, so install them with the join command.
- **First run:** join a machine on the Spaces page, then create a project (消息 → 新建项目) and follow the access
  checks to set up repository access and `gh`. Bots are added in the project's settings. Spaces can be removed on the
  Spaces page.
- **Space auto-update.** Spaces follow the server: when the space-facing code changes (its build id, `internal/spacebuild`, follows the source),
  a space finishes its current work, downloads the matching binary from the server, verifies it, replaces itself and
  restarts. Server-only releases do not restart spaces. To opt out: `CADORA_SPACE_AUTO_UPDATE=off` on the server, or
  `cadora space run --no-auto-update` (or `"noAutoUpdate": true` in the space's `config.json`) on one space. Spaces
  installed before this feature need one manual update; the Spaces page shows the command.
- **Slow requests.** API requests slower than 3 s log a `slow request:` line, and requests still running after 15 s
  log `request stalled:`. `docker compose logs cadora | grep -E "slow request|request stalled"` finds them;
  `/api/v1/debug/requests` (signed in) shows per-endpoint stats. Thresholds: `CADORA_SLOW_REQUEST`,
  `CADORA_STALL_REQUEST`. More in [docs/operations.md](../docs/operations.md).
- **Read cache.** The board's first screen, the bot list and the conversation list are cached until any write, at
  most `CADORA_READ_CACHE_TTL` (default `10s`, `0` turns it off).

## Without Docker

```sh
sh scripts/release.sh                                   # dist/release/cadora-{linux,darwin}-{amd64,arm64}
# on the server (VPS):
printf 'a long password\n' | cadora user set-password me
cadora service install server --public-url https://cadora.example.com   # systemd (Linux) or launchd (macOS), starts at boot
mkdir -p ~/.cadora/releases && cp dist/release/cadora-darwin-arm64 ~/.cadora/releases/   # binaries other machines download
```

The server listens on port 8740 on every interface (`--addr` or `CADORA_ADDR` changes it, e.g. `127.0.0.1:8740` to
keep it to the machine); put HTTPS in front with your reverse proxy. Data lives in `~/.cadora` (or `--data DIR`, or
`CADORA_DATA`).

## Releasing (maintainers)

Branches, channels, the release script and hotfixes: [CONTRIBUTING.md](../CONTRIBUTING.md#releasing-maintainers).
