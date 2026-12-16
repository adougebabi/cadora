# Cadora

**Your AI project team — PM, design, dev, verify — on your own cheap machines, run from your phone like a group chat.
Every "done" comes with evidence.**

[中文说明](README.zh-CN.md) · [Deploy](deploy/README.md) · [Contributing](CONTRIBUTING.md) · [Design](docs/design.md)

<p align="center">
  <img src="docs/images/board.png" alt="Project board: tasks moving through to-do, design, in progress and merge" width="72%">
  <img src="docs/images/chat-mobile.png" alt="Project group chat on a phone: a verify bot blocks a merge and says why" width="22%">
</p>
<p align="center"><sub>Demo data.</sub></p>

## What it is

You tell the project's PM bot what you want — "the avatar on the check-in page is broken", "add favorites". The PM
splits it into tasks, sends UI work to a design bot first when it needs a prototype, dispatches the work to dev
bots, and has a verify bot check the result against the design and the acceptance criteria. When it is done, the PM
reports back with screenshots, a preview link and check results. You tap merge.

- **A team, not a swarm.** Roles that mirror a real project: PM → design → dev → verify. Each bot is a role, an
  engine, a default machine, instructions and a quota policy; add, pause or re-engine them any time.
- **Bring your own engines.** Claude Code, Codex, OpenCode, Antigravity, or any coding CLI you can call with one
  shell command. PM runs on any OpenAI-compatible API — a cheap model is enough.
- **Your machines.** The control plane is one Go binary with SQLite (no Postgres, Redis or Kubernetes). The work runs
  on *spaces*: a Mac, a VPS, any machine you join with one command.
- **Done means verified.** Verify runs the deterministic checks in your recipe (scripts, HTTP, Playwright) against a
  baseline, so failures that were already there are not blamed on the change. Deterministic checks decide pass or
  fail; an LLM only explains failures. A merge check runs again before anything lands on your branch.
- **Project memory in git.** Direction, rules, design rules and decisions live in the repository's `.cadora/`, so
  every bot works from the same context and you can review changes to it like code.
- **Phone first.** A PWA you add to your home screen: an inbox across projects, a group chat per project, a board.

Status: first release candidate. The interface is in Chinese for now.

## Quick start

### 1. Run the server (Docker)

```sh
mkdir cadora && cd cadora
curl -fsSLO https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/.env.example -o .env
vi .env                                   # CADORA_IMAGE, CADORA_PUBLIC_URL
docker compose up -d
printf '%s\n' 'a long password' | docker compose exec -T cadora cadora user set-password me
```

Put HTTPS in front with your reverse proxy (it must allow long-lived connections) and open the site. Details,
image tags and running without Docker: [deploy/README.md](deploy/README.md).

### 2. Join a machine as a space

On the **Spaces** page, make an invite and run the command it shows on each machine that should do work:

```sh
curl -fsSL https://cadora.example.com/install.sh | sh -s -- space --invite CODE --name mac
```

It downloads the binary from your server, joins, and runs the space as a service (systemd or launchd). Spaces run
outside containers on purpose: they use the machine's git, coding CLIs and browser.

### 3. Create a project

Add a model under **Settings → 引擎 → API 引擎** (Anthropic or OpenAI-compatible) and pick it on the project's PM bot card; a new project's PM starts on an instance that is ready (with no instance at all PM runs on a rule-based mock). Then **消息 → 新建项目**:
the setup checks that each space can read and push the repository and, when changes merge through pull requests,
that `gh` is logged in — it shows what failed and the command to fix it. Add bots in the project's settings.

Engines: Claude Code, Codex, OpenCode and Antigravity (`agy`; sign in once with `agy` on each space) are built in.
Any other coding CLI can be one: Settings → 自定义引擎 takes one shell command (with `{prompt}` / `{prompt_file}`
placeholders), and every space that has the program offers it.

### Try it without anything

```sh
sh scripts/build.sh                      # web/ and the single binary dist/cadora (needs Go 1.26 and pnpm)
dist/cadora user set-password me         # password on stdin, 12+ characters
dist/cadora server --seed demo           # http://localhost:8740 with sample data
```

## Release channels

| Channel | Branch | Docker tags | For |
|---|---|---|---|
| **Stable** | `main`, tagged `vX.Y.Z` | `X.Y.Z`, `X.Y`, `latest` | Production. Pin a version. |
| **Dev** | `dev` | `dev`, `dev-<sha>` | The newest merged work. Try it; it may break. |

Releases are listed in [docs/releases.md](docs/releases.md) and on GitHub Releases. How the branches work:
[CONTRIBUTING.md](CONTRIBUTING.md#branches-and-channels).

## Documentation

| | |
|---|---|
| [deploy/README.md](deploy/README.md) | Install with Docker or as a service, image tags, reverse proxy, upgrades |
| [docs/operations.md](docs/operations.md) | Data and backups, space cleanup and auto-update, usage reports, slow requests |
| [docs/plugins.md](docs/plugins.md) | Engine plugins in any language (JSON-RPC over stdio) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development setup, branches, pull requests, releases |
| [docs/scope.md](docs/scope.md), [docs/design.md](docs/design.md) | Product scope and architecture (Chinese) |
| [docs/frontend-spec.md](docs/frontend-spec.md), [docs/ui-spec.md](docs/ui-spec.md) | Frontend and UI rules (Chinese) |
| [docs/acceptance.md](docs/acceptance.md) | End-to-end acceptance walkthrough (Chinese) |

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; security issues go through
[SECURITY.md](SECURITY.md), not public issues.

## License

[Apache License 2.0](LICENSE).
