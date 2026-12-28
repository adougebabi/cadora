# MVP 验收手册

对照 scope §14「怎样算 MVP 走通」的 6 条，一步一步做。每一步写了要敲的命令和应该看到什么。
已经由自动测试覆盖的部分标了测试名，你主要看真实环境里的表现。

准备：

- VPS：放控制面，同时也作为一个空间（开发 + 验收）。
- Mac：作为第二个空间，装好 Claude Code（`claude` 能用）、git、Node，用于本地模型和浏览器验收。
- 手机：用来提需求、看原型、合并。
- 还没有模型 API key 也可以：PM 会用 Mock（规则版），流程完全一样，只是理解能力有限。有 key 时见文末「接入模型」。

---

## 1. 控制面装在 VPS 上，不影响现有服务；VPS 和 Mac 都接入为空间

### 1.1 装控制面（VPS）

用 Docker：按 [deploy/README.zh-CN.md](../deploy/README.zh-CN.md) 用 `deploy/compose.yaml` 起一个容器（镜像里已经带了 Mac 和 Linux 的 cadora，1.2 的接入命令直接能用），然后跳到下面「反向代理」那一条。

不用 Docker：

```sh
# 在仓库里构建四个平台的二进制
sh scripts/release.sh                       # → dist/release/cadora-{linux,darwin}-{amd64,arm64}

# 装到 VPS（这里以 linux-arm64 为例），并放好给其他机器下载的二进制
install -m 755 dist/release/cadora-linux-arm64 ~/.local/bin/cadora
mkdir -p ~/.cadora/releases && cp dist/release/cadora-darwin-arm64 ~/.cadora/releases/

printf '你的密码\n' | cadora user set-password me
cadora service install server --public-url https://cadora.你的域名
```

- 控制面默认监听所有网卡的 8740 端口。只想让本机的反向代理访问，就装的时候加 `--addr 127.0.0.1:8740`。
- 在反向代理（Caddy / Nginx）里加一个站点指向控制面的 8740 端口，要支持长连接（SSE 和空间的长轮询）。Caddy 示例：

  ```
  cadora.你的域名 {
      reverse_proxy 127.0.0.1:8740 {
          flush_interval -1
      }
  }
  ```

- 看日志：`journalctl --user -u cadora-server -f`；服务开机自启（已经帮你开了 `loginctl enable-linger`，SSH 断开后也不会停）。

应该看到：手机打开 `https://cadora.你的域名`，登录后是 bot 列表。

### 1.2 VPS 和 Mac 接入为空间

在手机上：**空间 → 接入新空间 → 生成邀请**，复制那一条命令，分别在 VPS 和 Mac 上运行（每台机器各生成一次邀请，`--name` 改成 `vps` / `mac`）：

```sh
curl -fsSL https://cadora.你的域名/install.sh | sh -s -- space --invite <邀请码> --name mac
```

它会下载这台机器对应的二进制、加入、并设为开机自启（Mac 上是 launchd，日志在 `~/.cadora/space.log`）。

应该看到：空间页两台机器都是「在线」，列出各自检测到的引擎（Claude Code 等）、浏览器、CPU 和内存。

---

## 2. companion-chat：带界面改动的需求，从手机走完全程

### 2.1 接入项目

手机或电脑上：消息页右上角「新建项目」→ 填仓库地址（如 `git@github.com:你/companion-chat.git`）、目标分支，勾选 `vps` 和 `mac`，选合并方式 → 「建好，去检查」。

接入检查页会让每台空间检查一遍，结果逐项显示：

- 读取仓库、目标分支、推送权限：用 `git ls-remote` 和 `git push --dry-run` 检查，不会改动仓库；
- GitHub CLI（gh）：合并方式是「开 PR」时才检查，要装好并登录；
- 没通过的项下面有原因和要在那台机器上执行的命令（比如 `gh auth login`），处理完点「重新检查」。

同一页还能看到每个 bot 的引擎在哪些空间上可用、PM 的模型是否配置，全部通过后「和 PM 对话」。
以后在项目设置里也能打开「接入检查」。命令行的 `cadora project add` / `project assign` 仍然可用。

### 2.2 把 AEL 的知识搬过来（可选，但推荐）

companion-chat 已经有 `.ael/` 下的方向、规范和决策（64 份，约 600KB，在上限之内）：

```sh
cd ~/project/companion-chat
cadora knowledge import-ael .               # 复制到 .cadora/，.ael 不动
cp ~/cadora/docs/examples/companion-chat-verify.yaml .cadora/recipes/verify.yaml   # 验收配方草稿，按需调整
git add .cadora && git commit -m "chore: cadora 知识和验收配方" && git push
```

应该看到：项目组右上角的「项目知识」页里有方向和规范；之后开发 bot 的派工说明会按改动范围带上相关规范。

### 补建验收配方和预览

目标分支缺少配方或预览服务时，可在项目设置的推进方式中点「补建验收配方」，到 PM 会话发起普通开发任务。建单时将检查依赖的新文件逐个填入 `creates`。交稿后，执行空间在任务代码上运行建单时约定的检查，验收仍从目标分支读取配方与规则。可以用 `cadora recipe validate .cadora/recipes/verify.yaml` 静态检查候选配方，再用自备依赖和端口的命令验证启动行为。

配方合并后，在执行空间上用以下命令独立验证。命令从远端取目标分支，在临时目录运行准备步骤、启动预览并检查配置的健康路径，结束时关闭服务并清理目录。

```sh
cadora recipe preview-check --repo "$PROJECT_REPO" --target "$TARGET_BRANCH"
```

### 2.3 走一遍

在手机上，companion-chat 的 PM 对话里说一个**带界面改动**的需求，例如「聊天页加一个收藏按钮，收藏的消息能在新的收藏夹页里看到」。

应该依次看到（全程不用登录任何机器）：

1. PM 回复：这个有界面改动，先出原型；项目组里出现派给设计 bot 的消息。
2. 设计 bot 做完后，收件箱和 PM 对话里出现原型卡片；点开能在手机上直接点原型，有 375 和 1280 两张截图。
3. 「修改」写意见 → 出第 2 版；「通过」→ 开发任务开始排队，带着原型。
4. 开发 bot 提交 → 验收（配方里的检查 + 截图）；任务页能看到每项检查、截图，和原型并排对比。
5. 验收通过 → 收件箱「待合并」→ 点「合并」→ 项目组里「已合并到 main」。

---

## 3. 纯后端需求跳过设计，在 Mac 上验收

项目设置 → 空间分配 → **验收空间**只选 `mac`（开发空间可以选 `vps`）。

在 PM 对话里说一个纯后端需求（不含页面、按钮等字眼），例如「记忆检索接口按时间倒序返回」。

应该看到：PM 直接建开发任务，没有设计环节；开发在 VPS 上跑，「开始验收：… @ mac」；通过后合并。

---

## 4. 两个任务在不同空间上并发，合并队列串行合并

在 PM 对话里连着提两个改动范围不同的需求（或者在看板上建两个任务，分别派给两个开发 bot）。
开发空间选 `vps` 和 `mac` 两台。

应该看到：项目组里两条「开始开发」分别在 `@ vps` 和 `@ mac`；合并时第二个等第一个合并完，先把最新 main 合并进任务分支并重跑检查，通过后压缩成一个提交合进 main。

自动测试：`TestTwoSpacesSerialMerge`（两个空间同时开发、合并不重叠、main 上两处改动都在）。

---

## 5. 遇到一次额度用尽：挂起，重置后自动续跑

Claude 订阅窗口用满时会自然发生（空间页能看到「窗口已用 xx%」）。

应该看到：任务停在「额度用尽，HH:MM 后自动续跑」，bot 状态是卡住；收件箱「额度」条目；到点后自动接着跑，不用你操作。
如果 bot 设置了「额度用尽时改用」备用引擎，窗口用到 95% 就会提前换用。

自动测试：`TestQuotaSuspendsAndResumes`、`TestFallbackWhenWindowNearlyUsed`（store 包），Claude 的额度事件解析在 `engine` 包里按真实输出验证过。

---

## 6. 控制面空闲内存低于 100MB

```sh
ps -o rss= -p $(systemctl --user show -p MainPID --value cadora-server) | awk '{printf "%.1f MB\n", $1/1024}'
```

参考：空库空闲约 13MB（2026-12-10 在 linux-arm64 上测得）。

---

## 其他命令行工具当引擎（Gemini、Qwen、Aider…）

设置 → 自定义引擎 → 添加引擎，写一条命令。添加时可以点示例一键填入，这三条都在全新的任务工作目录里实测过（2026-12-11，gemini 0.73.0、qwen 0.29.9、aider 0.86.2）。示例的唯一来源是 `internal/onboard/engines.go`，装好三个工具、配好密钥后可以重跑实测：`CADORA_LIVE_ENGINES=1 go test -run TestEngineExamplesLive -v ./internal/onboard/`。

| 引擎 | 命令 | 额度用完的标志 |
| --- | --- | --- |
| gemini | `gemini --yolo --skip-trust -p {prompt} < /dev/null` | `quota\|rate limit\|resource exhausted\|429` |
| qwen | `qwen --yolo {prompt} < /dev/null` | `quota\|rate limit\|429` |
| aider | `aider --yes-always --no-auto-commits --no-gitignore --chat-history-file /dev/null --input-history-file /dev/null --message-file {prompt_file}; s=$?; rm -rf .aider.tags.cache.v4; exit $s` | 不填 |

- 密钥和模型按各工具自己的方式配在空间的环境变量里（如 `GEMINI_API_KEY`；qwen 走 OpenAI 兼容接口时是 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`；aider 是 `OPENAI_API_KEY` 等加 `AIDER_MODEL`），不写进命令；
- gemini 不加 `--skip-trust` 时，在没被信任过的目录里会直接退出（退出码 55），而每个任务的工作目录都是新的；
- gemini、qwen 会把标准输入拼到提示词后面，`< /dev/null` 避免任务说明发两遍；
- aider 调接口失败或额度用完时也以退出码 0 结束，所以不填额度标志，这种情况表现为「完成但没有改动」；命令里的其余参数让它不往仓库里留自己的文件（不改 `.gitignore`、不写历史、删掉标签缓存）。

规则：

- `{prompt}` 换成任务说明，`{prompt_file}` 换成存着任务说明的文件路径，`{model}` 换成 bot 的模型，`{effort}` 换成 bot 在这档难度上的思考强度（没设置时为空），都会自动加引号；任务说明也从标准输入传入，并放在 `$TASK_PROMPT`、`$TASK_PROMPT_FILE` 里，模型和思考强度也在 `$TASK_MODEL`、`$TASK_EFFORT` 里；
- 空间在任务的工作目录里执行它，退出码 0 算完成，改动由空间提交；
- 「额度用完的标志」填了的话，失败输出里出现这些文字时按额度用尽处理（挂起，恢复后续跑）。

定义会下发到所有空间，装了这个程序的空间自动提供这个引擎（空间页能看到），然后在「添加 bot」里选它。

## 接入模型（有 key 之后）

PM 用的模型是一个 API 引擎实例，和其他 bot 的 API 引擎是同一种东西，只是 PM 只能选 API 引擎（不能用命令行引擎）。

1. 设置 → 引擎 → API 引擎 → 添加：
   - 接口格式：Anthropic（Messages API）或 OpenAI 兼容（chat completions），两种 PM 都能用；
   - Base URL：OpenAI 兼容到 `/v1` 为止，例如 `https://api.deepseek.com/v1`；Anthropic 不带 `/v1`，例如 `https://api.anthropic.com`；
   - API Key、模型（例如 `deepseek-chat`）；
   - 「能看图片」：模型支持看图才打开，否则发给 PM 的图片会被拦下、文字保留；
   - 单价（美元/百万 token）：可不填，不填按内置价目表按模型名算。
2. 点「测试」看到连通正常。
3. 在项目 PM 的 bot 卡片里选这个实例，可以再选一个备用 API 引擎（主模型限流、额度用完、鉴权失败或连不上时自动改用）。改了立即生效，不用重启；新建项目的 PM 会自动用一个可用的实例。

辅助模型（滚动摘要、验收失败的人话解释）在「设置 → 模型」里选一个 API 引擎实例；不选时由各项目 PM 的模型来做。

从旧版本升级：旧的「设置 → 模型来源」（以及 `.env` 里的 `CADORA_PROVIDER_*`）会在第一次启动时变成一个 API 引擎实例（例如「DeepSeek」），所有 PM 改用它；旧的辅助模型同样变成一个实例。Key 只存在服务器上，页面上不会再显示。

## 已知限制

- Codex、OpenCode、Antigravity 引擎按文档实现，还没有对真实 CLI 验证；第一次用时看一下运行日志。Antigravity 要先在空间那台机器上运行一次 `agy` 登录。
- PR 合并方式依赖空间上的 `gh`，还没有在真实 GitHub 仓库上跑过；先用「直接推送」最稳。`gh` 连的是仓库地址里的主机（https 和 `git@host:owner/repo` 都认，通过 `GH_HOST` 传给 gh），自建的 GitHub Enterprise 先在空间上 `gh auth login --hostname <主机>`。
- 欠账的「派给 bot 补上」目前只是关掉提醒。

## 核对已完成任务的折合费用

控制面使用新版价格表后，用已登录的会话请求 `GET /api/v1/tasks/{id}/usage`，将 `{id}` 换成任务 ID。每次请求都会通过 `Store.TaskUsage` 读取账本。运行已有正金额时沿用该值，否则按当前价格表折算已知用量。折算结果只随接口返回，无需迁移或回写，直接查账本的 `cost` 仍可能为零。

例如，某任务只有一次有用量的运行，模型为 `gpt-6.3-astra`，原费用为零，总输入 100,000、缓存命中 80,000、输出 1,000，无缓存写入。按每百万 token 的美元单价，费用为 `(20,000 × 8 + 80,000 × 0.40 + 1,000 × 40) / 1,000,000 = 0.232`。接口应返回 `cost=0.232`、`estimated=true`，`unpriced` 为零时省略。历史运行缺少缓存命中记录时，按零命中计算，同样的输入和输出折合 0.84 美元。

运行 `go test ./internal/store -run '^TestTaskUsageCompletedAstra$' -count=1` 可验证上述两次运行在同一已完成任务中合计 1.072 美元，连续读取两次金额一致。
