# 部署

[English](README.md)

## Docker（推荐）

镜像：`adoumibaba/cadora`，linux/amd64 和 linux/arm64。

| 标签 | 含义 |
|---|---|
| `0.1.0`、`0.1` | 正式版本，生产用这个 |
| `latest` | 最新的正式版本 |
| `dev`、`dev-<提交>` | 开发镜像：dev 分支上最新合并的代码，试用，不保证稳定 |

```sh
mkdir cadora && cd cadora
curl -fsSLO https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/.env.example -o .env
vi .env                                   # CADORA_IMAGE、CADORA_PUBLIC_URL
docker compose up -d
printf '%s\n' '一个够长的密码' | docker compose exec -T cadora cadora user set-password me
```

- 默认发布在宿主机所有网卡的 8740 端口，反向代理不管在宿主机、另一个容器还是另一台机器上都能连到；在反向代理里加一个站点指过去（要支持长连接），HTTPS 由反向代理负责。
  - 反向代理也在 Docker 里时，最好让两个容器进同一个网络，代理直接指 `cadora:8740`，这时可以把 `CADORA_BIND` 改成 `127.0.0.1`，不对外暴露明文端口。
  - 注意：Docker 发布的端口会绕过 ufw。不想让 8740 被公网直接访问，就用上面的 `CADORA_BIND=127.0.0.1` 或者云厂商的安全组挡住。
- 模型：PM 用的是 API 引擎实例（Anthropic 或 OpenAI 兼容接口），在应用的「设置 → 引擎 → API 引擎」里添加，再到每个项目 PM 的 bot 卡片里选，改了立即生效，不用重启。以前写在 `.env` 里的 `CADORA_PROVIDER_*` 和旧的「设置 → 模型来源」会在第一次启动时自动变成一个 API 引擎实例，所有 PM 都改用它；之后环境变量可以删掉。
- 数据在 `cadora-data` 卷里（一个 SQLite 文件和原型文件）。备份：`docker compose exec cadora cadora backup /data/backup.db`，再从卷里拷出来。升级数据库结构前，启动时会先在同目录写一份 `control.db.v<旧版本>-<时间>.bak` 并校验（完整性和版本号），校验不通过就不升级；确认升级正常后可以手动删掉。
- 升级：改 `.env` 里的版本号，`docker compose pull && docker compose up -d`。
- 镜像里带着 Linux 和 macOS 的 cadora，空间页的「接入」命令（`curl …/install.sh | sh -s -- space …`）直接能用，Mac 不用另外下载。
- 第一次用：先在「空间」页接入一台机器，再在消息页右上角「新建项目」，跟着「接入检查」把仓库权限和 gh 配好；bot 在项目设置里加。空间可以在空间页删除。
- 空间（干活的机器）不放进容器：它要用机器上的 git、Claude Code 和浏览器，按接入命令装在机器上。
- 空间会跟着服务端自动更新：服务端里空间相关的代码有变化（`store.SpaceRevision` 加了 1）时，空间等手头任务跑完，从服务端下载同版本的程序、校验后替换自己并原地重启。只改服务端的发布不会让空间重启。不想自动更新：服务端设 `CADORA_SPACE_AUTO_UPDATE=off`，或者在单台空间上用 `cadora space run --no-auto-update`（或在空间的 `config.json` 里写 `"noAutoUpdate": true`）。这个功能之前装的空间要手动更新一次，空间页会给出命令。
- 慢请求排查：超过 3 秒的接口请求会在服务端日志里记一行 `slow request:`（路径、状态码、耗时、是否命中缓存、当时并发数、排队等数据库的时间，看板首屏还带各部分耗时）；超过 15 秒还没返回的，在跑着的时候就记一行 `request stalled:`。`docker compose logs cadora | grep -E "slow request|request stalled"` 能查到。登录后打开 `/api/v1/debug/requests` 能看到各接口的次数、平均和最长耗时、缓存命中数和最近 100 条慢请求。阈值用 `CADORA_SLOW_REQUEST`、`CADORA_STALL_REQUEST` 改（如 `2s`）。
- 看板首屏（overview）、bot 列表和会话列表有读缓存：有任何写入就失效，否则最多复用 `CADORA_READ_CACHE_TTL`（默认 `10s`，设 `0` 关闭）。

## 不用 Docker

见仓库根目录 README 的 Install：`scripts/release.sh` 构建二进制，`cadora service install server` 注册为系统服务。

## 发布流程（维护者）

分支和渠道、发版脚本、热修复流程见 [CONTRIBUTING.md](../CONTRIBUTING.md#releasing-maintainers)。简要：

1. 日常改动：从 `dev` 拉分支，PR 合回 `dev`（压缩合并）。CI 在 PR 上把关，管理员也不例外；合并后直接发布开发镜像 `dev`、`dev-<提交>`，不再重跑 CI。
2. 发正式版本：`sh scripts/ship.sh vX.Y.Z`。脚本把 dev 以普通合并提交并入 main，打标签，再经 PR 把 main 合回 dev。标签会触发完整 CI，通过后发布 `X.Y.Z`、`X.Y`、`latest`，附带 SBOM 和构建来源证明。
3. 需要的仓库 Secrets：`DOCKER_HUB_USERNAME`、`DOCKER_HUB_ACCESS_TOKEN`（Docker Hub 的 Access Token，权限 Read & Write）。
4. 改了空间端的行为（`internal/space`、`internal/engine`，或空间必须理解的新 `RunSpec` 字段）时，把 `internal/store/runs.go` 里的 `SpaceRevision` 加 1，空间才会自动更新到这个版本。
