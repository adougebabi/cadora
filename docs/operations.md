# Operations

Running a Cadora server and its spaces day to day. Installing: [deploy/README.md](../deploy/README.md).

## Data and backups

Data lives in `~/.cadora` (or `--data DIR`, or `CADORA_DATA`; `/data` in the Docker image): one SQLite file
`control.db` plus prototype files.

- `cadora backup FILE` writes a consistent copy while the server runs.
- Before upgrading an existing database's schema, startup writes `control.db.v<N>-<time>.bak` next to it and checks
  the copy (integrity and version). If the copy fails, the upgrade does not start. Once the upgrade looks good the
  `.bak` file can be deleted by hand.

## Space cleanup

The space patrols on startup and every 30 seconds by default. Set `patrolIntervalSeconds` to a positive integer in
`<data>/space/config.json` and restart the space to change the interval. Each pass checks registered processes,
worktrees, local task branches and dependency caches. It logs protected tasks and posts one summary per affected
project as the first cleaned task's bot (in task ID order). Empty passes stay silent.

The space removes completed worktrees including nested build outputs and local caches. Failed and canceled tasks
stay for `cleanup.retainFailedDays` days (default 3). Cleanup logs report logical file sizes in `freed_bytes`. Hard
links and sparse files can make the change in free disk space differ from this count.

Runs share npm, pnpm and Yarn caches per repository under `<data>/space/dependencies`. Set `dependencyCacheBytes` in
`<data>/space/config.json` and restart the space to change the total limit (default 10 GiB, zero evicts all idle
data). After runs and on periodic disk checks the space evicts entire idle stores in order of last use. Active
stores count toward the limit and remain protected until the last user finishes. Caches outside this directory,
including explicit recipe overrides, are unmanaged.

On startup, every 5 minutes and on a manual cleanup the space also removes what finished verifications left in
`~/.cache`: `cadora-verify/<port>` (program and `data`) and `cadora-gotmp/go-build*` untouched for an hour. It first
logs `cleanup verify-cache` with the path, size and reason. A directory stays, with a `cleanup skip verify-cache`
line, while a process uses (open or memory-mapped files, working directory) or names it, its port answers, its
verification has not ended, or its state cannot be determined (always the case without `/proc`, e.g. on macOS). What
cannot be read of a process counts as unknown. The same goes for an entry whose use cannot be checked, such as a pipe
or socket left in the directory. Only for processes that the system shows to be unrelated (system services, login
sessions, and other users' processes older than the directory; a name or another user alone proves nothing) and hide
all their files does the space ask the kernel instead, with a file lease, whether anything has a file in the directory
open. Any other process of this user that hides its files keeps the directories until it exits.

## Space auto-update

Spaces follow the server: when the space-facing code changes (its build id, `internal/spacebuild`, follows the source), a space finishes its
current work, downloads the matching binary from the server, verifies it, replaces itself and restarts. A release
that only changes the server does not restart spaces. To opt out, set `CADORA_SPACE_AUTO_UPDATE=off` on the server,
or run a single space with `cadora space run --no-auto-update` (or `"noAutoUpdate": true` in its `config.json`).

## Usage per completed task

Run `cadora usage --project demo --days 7` on the server. Omit `--days` for all history.
The window selects tasks by completion time. Each row includes every run that started, even earlier failures,
and sums runtime in seconds. Cached reads are part of input. A dash means the full price is unavailable,
so the task is excluded from average cost. The ledger records missing model prices as zero.

The cache hit rate is cached reads divided by input. Rework counts input plus output from the first
redispatch after a rejection through completion, divided by all tokens for the listed tasks.
PM calls have no task ID, so their share uses all project tokens recorded during the window.

## Slow requests

Requests slower than 3 s log a `slow request:` line (path, status, duration, cache hit, concurrency, time spent
waiting for the database; the board's first screen adds a per-part breakdown). Requests still running after 15 s log
`request stalled:` while they run. Signed in, `/api/v1/debug/requests` shows counts, average and longest durations,
cache hits and the last 100 slow requests. Thresholds: `CADORA_SLOW_REQUEST`, `CADORA_STALL_REQUEST` (e.g. `2s`).

The board overview, bot list and conversation list are served from a read cache that any write invalidates;
otherwise an entry lives at most `CADORA_READ_CACHE_TTL` (default `10s`, `0` turns it off).

## Cadora 问题反馈

在「设置 → Cadora 问题反馈」连接 GitHub 时，打开 GitHub 的设备验证页并输入页面显示的 8 位设备码。连接后，Cadora 会以你的 GitHub 账号自动向 `adougebabi/cadora` 提交反馈，并自动续期令牌。未连接或需要重新授权时，反馈仍会经过检查并保存。通过检查后，可以打开预填链接，在 GitHub 上确认并手动提交。

部署者可在 GitHub 的「Settings → Developer settings → GitHub Apps」注册反馈应用。

1. 创建 GitHub App，在仓库权限中只授予 **Issues** 读写。GitHub 会自动附带 Metadata 只读权限。
2. 勾选 **Enable Device Flow**，关闭 Webhook，保留用户访问令牌的过期设置。设备流无需回调地址或 Client Secret。
3. 安装范围选 **Any account**，让仓库外的用户也能授权。将 App 只安装到目标仓库 `adougebabi/cadora`。
4. 将公开的 Client ID 填入 `CADORA_GITHUB_APP_CLIENT_ID`，它会覆盖程序内置值。发布前用非仓库成员账号连接并实际提交一条 issue，确认自动提交可用。

`CADORA_GITHUB_WEB_URL` 默认使用 `https://github.com`，测试时可覆盖设备流请求地址。测试 REST API 时可用 `CADORA_GITHUB_API_URL` 覆盖 API 地址。

公开 issue 不会写入项目名、仓库名、空间名、任务号、运行号、网址、邮箱、IP、路径、文件名、提交哈希、账号提及、密码、密钥、令牌、代码块或日志。运行环境只包含 Cadora 版本、空间程序版本和引擎类型。

需要停止自动提交时，在设置中断开 GitHub。这会清除本机授权和可能残留的个人访问令牌。要撤销 GitHub 上的应用授权，请打开 GitHub 的「Settings → Applications → Authorized GitHub Apps」，找到反馈 App 并选择 **Revoke**。[已授权的应用](https://github.com/settings/apps/authorizations)

数据库备份包含访问令牌和续期令牌。请像保管密码一样保管备份。GitHub 撤销授权后，备份中的对应令牌也会失效。

### 从旧版本升级

升级后首次启动会自动删除本机保存的旧反馈令牌。升级前的备份仍保留当时保存的令牌，请到 GitHub 的「Settings → Developer settings → Personal access tokens」撤销旧令牌。要继续自动提交反馈，请在「设置 → Cadora 问题反馈」连接 GitHub。[GitHub 个人访问令牌](https://github.com/settings/tokens)

仅回退本次令牌移除时，停止服务后可直接用旧程序打开当前数据库。若旧版本仍需个人访问令牌，请重新填写有效令牌，或从升级前的备份恢复。已创建的 GitHub issue 不会自动撤回。
