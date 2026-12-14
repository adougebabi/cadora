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

## Space auto-update

Spaces follow the server: when the space-facing code changes (`store.SpaceRevision` goes up), a space finishes its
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
