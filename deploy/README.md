# 部署

## Docker（推荐）

镜像：`<docker-hub-username>/cadora`，linux/amd64 和 linux/arm64。

| 标签 | 含义 |
|---|---|
| `0.1.0`、`0.1` | 正式版本，生产用这个 |
| `latest` | 最新的正式版本 |
| `dev`、`dev-<提交>` | 开发镜像：dev 分支上最新合并的代码，试用，不保证稳定 |

```sh
mkdir cadora && cd cadora
curl -fsSLO https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/.env.example -o .env
vi .env                                   # CADORA_IMAGE、CADORA_PUBLIC_URL，有 key 再填模型
docker compose up -d
printf '%s\n' '一个够长的密码' | docker compose exec -T cadora cadora user set-password me
```

- 只监听本机 `127.0.0.1:8740`，不影响现有服务；在现有反向代理里加一个站点指过去（要支持长连接）。
- 数据在 `cadora-data` 卷里（一个 SQLite 文件和原型文件）。备份：`docker compose exec cadora cadora backup /data/backup.db`，再从卷里拷出来。
- 升级：改 `.env` 里的版本号，`docker compose pull && docker compose up -d`。
- 镜像里带着 Linux 和 macOS 的 cadora，空间页的「接入」命令（`curl …/install.sh | sh -s -- space …`）直接能用，Mac 不用另外下载。
- 空间（干活的机器）不放进容器：它要用机器上的 git、Claude Code 和浏览器，按接入命令装在机器上。

## 不用 Docker

见仓库根目录 README 的 Install：`scripts/release.sh` 构建二进制，`cadora service install server` 注册为系统服务。

## 发布流程（维护者）

分支：`dev` 是开发分支，`main` 是发布分支，两个都只接受 PR（在 GitHub 上开分支保护，要求 CI 通过）。

1. 日常改动：从 `dev` 拉功能分支，PR 合回 `dev`。CI（格式、vet、全部测试、前端构建、镜像构建）通过才能合并；合并后自动发布开发镜像 `dev`、`dev-<提交>`。
2. 发正式版本：从 `dev` 向 `main` 提 PR，合并后在 main 上打 `vX.Y.Z` 标签并推送。工作流会先在这个提交上再跑一遍 CI，确认标签在 main 上，然后构建多架构镜像推到 Docker Hub（`X.Y.Z`、`X.Y`、`latest`），附带 SBOM 和构建来源证明。
3. 需要的仓库 Secrets：`DOCKER_HUB_USERNAME`、`DOCKER_HUB_ACCESS_TOKEN`（Docker Hub 的 Access Token，权限 Read & Write）。
