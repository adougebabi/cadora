# Cadora

**一支按真实项目分工组建的 AI 团队（PM、设计、开发、验收），跑在你自己的便宜机器上。你在手机上像管理一个群一样管理它，每次交付都附带证据。**

[English](README.md) · [部署](deploy/README.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [设计](docs/design.md)

<p align="center">
  <img src="docs/images/board.png" alt="任务看板：任务从待办、设计、进行中流向合并" width="72%">
  <img src="docs/images/chat-mobile.png" alt="手机上的项目群聊：验收 bot 拦下合并并说明原因" width="22%">
</p>
<p align="center"><sub>示例数据。</sub></p>

## 它是什么

你告诉项目的 PM bot 想要什么，比如「签到页头像不显示」「加一个收藏功能」。PM 把需求拆成任务；需要原型的界面改动先交给设计 bot，再派给开发 bot，最后由验收 bot 对照设计稿和验收标准检查。完成后 PM 回报，附上截图、预览链接和检查结果。你点「合并」，这件事就结束了。

- **一支团队，而不是一群 agent。** 按真实项目分工：PM → 设计 → 开发 → 验收。每个 bot 由角色、引擎、默认机器、指令和额度策略组成，随时可以增加、停用或换引擎。
- **引擎自带。** Claude Code、Codex、OpenCode、Antigravity，或者任何能用一条 shell 命令调用的编程 CLI。PM 用任意 OpenAI 兼容接口，便宜的模型就够。
- **跑在你自己的机器上。** 控制面是一个 Go 程序加 SQLite，不需要 Postgres、Redis 或 K8s。活儿在「空间」上干：一台 Mac、一台 VPS，任何一条命令就能接入的机器。
- **完成要有证据。** 验收按配方跑确定性检查（脚本、HTTP、Playwright），并和基线对比，原本就失败的检查不算在这次改动头上。通过与否由确定性检查决定，LLM 只负责解释失败原因。合入分支前还会再跑一次合并检查。
- **项目记忆放在 git 里。** 方向、规范、设计规范和决策都放在仓库的 `.cadora/` 里，所有 bot 读同一份上下文，改动可以像代码一样审查。
- **手机优先。** PWA，可以添加到主屏：跨项目的收件箱、每个项目一个群聊、一个看板。

状态：第一个正式版本的候选版。界面目前是中文。

## 快速开始

### 1. 运行服务端（Docker）

```sh
mkdir cadora && cd cadora
curl -fsSLO https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/adougebabi/cadora/main/deploy/.env.example -o .env
vi .env                                   # CADORA_IMAGE、CADORA_PUBLIC_URL
docker compose up -d
printf '%s\n' '一个够长的密码' | docker compose exec -T cadora cadora user set-password me
```

在反向代理里加 HTTPS（要支持长连接），然后打开站点。镜像标签、不用 Docker 的安装方式等细节见 [deploy/README.zh-CN.md](deploy/README.zh-CN.md)。

### 2. 接入一台机器作为空间

在「空间」页生成邀请，在每台要干活的机器上运行页面给出的命令：

```sh
curl -fsSL https://cadora.example.com/install.sh | sh -s -- space --invite CODE --name mac
```

它从你的服务端下载程序、加入，并注册为系统服务（systemd 或 launchd）。空间特意不放进容器：它要用机器上的 git、编程 CLI 和浏览器。

### 3. 新建项目

先在「设置 → 引擎 → API 引擎」里加一个模型（Anthropic 或 OpenAI 兼容接口），再在项目 PM 的 bot 卡片里选它；新项目的 PM 会自动用一个可用的实例（一个实例都没有时 PM 用规则版的 mock）。然后「消息 → 新建项目」：接入检查会确认每个空间能读写仓库；通过 PR 合并时，还会检查 `gh` 是否已登录，失败时会给出修复命令。bot 在项目设置里添加。

引擎：内置 Claude Code、Codex、OpenCode 和 Antigravity（`agy`，在每个空间上先用 `agy` 登录一次）。其他编程 CLI 也能当引擎：「设置 → 自定义引擎」填一条 shell 命令（可用 `{prompt}` / `{prompt_file}` 占位），装了这个程序的空间都会提供它。

### 本地试用

```sh
sh scripts/build.sh                      # 构建 web/ 和单个程序 dist/cadora（需要 Go 1.26 和 pnpm）
dist/cadora user set-password me         # 从标准输入读密码，至少 12 个字符
dist/cadora server --seed demo           # http://localhost:8740，带示例数据
```

## 发布渠道

| 渠道 | 分支 | Docker 标签 | 用途 |
|---|---|---|---|
| **稳定版** | `main`，打 `vX.Y.Z` 标签 | `X.Y.Z`、`X.Y`、`latest` | 生产环境，固定版本号 |
| **开发版** | `dev` | `dev`、`dev-<提交>` | 最新合并的代码，可以试用，不保证稳定 |

发版记录见 [docs/releases.md](docs/releases.md) 和 GitHub Releases。分支怎么流转见 [CONTRIBUTING.md](CONTRIBUTING.md#branches-and-channels)。

## 文档

| | |
|---|---|
| [deploy/README.zh-CN.md](deploy/README.zh-CN.md) | Docker 或系统服务安装、镜像标签、反向代理、升级 |
| [docs/operations.md](docs/operations.md) | 数据与备份、空间清理与自动更新、用量统计、慢请求排查（英文） |
| [docs/plugins.md](docs/plugins.md) | 任意语言编写的引擎插件（stdio 上的 JSON-RPC，英文） |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 开发环境、分支、PR、发版（英文） |
| [docs/scope.md](docs/scope.md)、[docs/design.md](docs/design.md) | 产品范围和架构 |
| [docs/frontend-spec.md](docs/frontend-spec.md)、[docs/ui-spec.md](docs/ui-spec.md) | 前端和界面规范 |
| [docs/acceptance.md](docs/acceptance.md) | 端到端验收流程 |

## 参与贡献

欢迎提 issue 和 PR，请先读 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要公开提 issue。

## 许可证

[Apache License 2.0](LICENSE)。
