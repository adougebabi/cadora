# Cadora 设计（草案 v1）

日期：2026-12-09
依据：[scope.md](scope.md)（草案 v3）。本文回答「怎么做」。

---

## 1. 总体结构

```
┌──────────────────────── 控制面（cadora server，VPS 上） ────────────────────────┐
│  Web/PWA ── HTTP API + SSE ──┐                                                    │
│                              ├─ flow：状态机、检查、超时（纯逻辑）                │
│  Channel（Web 内置 / 插件）──┤─ sched：调度、冲突、WIP（纯逻辑）                  │
│                              ├─ pm：PM bot、收件箱 bot、记忆（调 Provider）       │
│  Provider / Notifier /       ├─ knowledge：仓库知识的镜像、提案（沿用 AEL kb/hub）│
│  Policy / Template（插件位）─┤─ spacehub：空间节点协议的服务端                    │
│                              └─ store：SQLite                                     │
└──────────────────────────────────────▲───────────────────────────────────────────┘
                                       │ HTTPS，由空间主动连出
        ┌──────────────────────────────┼──────────────────────────────┐
   ┌────┴─────┐                   ┌────┴─────┐                   ┌────┴─────┐
   │ 空间 VPS │                   │ 空间 Mac │                   │ 空间 …   │
   │ cadora   │  runner：worktree、隔离、日志                    │          │
   │ space    │  Engine（claude/codex/opencode/插件）             │          │
   │          │  Verifier（脚本/HTTP/Playwright/LLM/插件）        │          │
   └──────────┘                   └──────────┘                   └──────────┘
```

- 只有**一个二进制** `cadora`：`cadora server` 启动控制面，`cadora space join` 让一台机器作为空间节点接入，`cadora run …` 是运行中的 agent 用来回报的小工具，`cadora plugin …` 管理插件。
- 控制面**不需要 git 凭据，也不需要克隆代码**。凡是要碰代码的工作（开发、验收、合并、知识写回），都作为一次「运行」派到空间上执行。
- 控制面是唯一的权威：任务状态、归属、调度都由它决定，空间只执行被派来的运行。

### 1.1 Go 包和依赖方向

```
cmd/cadora
internal/brand        产品名、二进制名、环境变量前缀、目录名（§16「名字可以替换」）
internal/store        SQLite（modernc.org/sqlite）、迁移、备份
internal/flow         任务和运行的状态机、检查结果、超时规则（纯逻辑，不做 IO）
internal/sched        调度决策（纯函数：输入快照，输出派工）
internal/knowledge    仓库知识：方向、规范、设计规范、决策、规则、配方（由 AEL kb 演进）
internal/pm           PM bot、收件箱 bot、context 组装、记忆、工具
internal/conv         对话和时间线（消息、卡片、系统事件）
internal/spacehub     节点协议服务端、空间登记、在线状态
internal/space        节点端：连接、运行执行器（runner）、worktree、隔离、产物上传
internal/slot         扩展位接口：Engine、Verifier、Provider、Channel、Notifier、Policy、Template
internal/slot/builtin 内置实现
internal/plugin       外部插件宿主：清单、进程管理、JSON-RPC 适配
internal/api          HTTP API、SSE、认证（由 AEL hub/auth 演进）
internal/release      签名发行、升级（沿用 AEL）
internal/webui        嵌入的前端产物
web/                  React + Vite 的 PWA（技术栈见 §11.1）
```

依赖方向：`api → {pm, flow, sched, conv, knowledge, spacehub, store}`；`pm → {slot, knowledge, conv, store}`；`space → {slot, plugin}`。`flow`、`sched` 和 `knowledge` 不依赖 `store`，方便单测。

## 2. 核心概念和数据模型

以下是 SQLite 的表（字段只列关键的）。表名和列名都不带品牌名。

### 2.1 项目、bot、空间

| 表 | 关键字段 | 说明 |
|---|---|---|
| `projects` | id, name, repo_url, target_branch, settings(json) | settings 包括：是否启用设计环节、合并方式（direct/pr）、是否自动合并、打回上限、WIP 上限、超时默认动作、预算 |
| `bots` | id, project_id, role(pm/design/dev/verify), name, engine, engine_opts(json), default_space_id, instructions, fallback_engine, limits(json), enabled | PM 也是一个 bot（engine 填 Provider）。收件箱 bot 是全局唯一的，不建在这张表里 |
| `spaces` | id, name, token_hash, profile, labels(json), slots, detected(json), last_seen_at, state(online/offline/disabled) | detected 存自动探测的结果：CPU、内存、docker、浏览器、已登录的 CLI |
| `space_assignments` | project_id, space_id, roles(json: design/dev/verify/integrate) | 多对多。验收空间没单独指定时，就用开发空间 |
| `engine_accounts` | space_id, engine, state(ok/limited/missing), limited_until, last_error | 额度状态按「空间 × 引擎」记录，因为登录和订阅都绑在那台机器上 |
| `secrets` | id, project_id, name, ciphertext | 用控制面的密钥文件加密；派运行时只发该次运行被授予的那几项 |

### 2.2 工作

| 表 | 关键字段 | 说明 |
|---|---|---|
| `requirements` | id, project_id, kind(bug/feature/question/idea), title, body, source_msg_id, state | PM 分诊后的需求，对应项目组里的一个话题 |
| `tasks` | id, project_id, requirement_id, kind(design/dev/spike/knowledge), title, brief, criteria(json), areas(json), deps(json), state, bot_id, base_sha, branch, rework_count, milestone_id, flags(json), parked_reason, deadline_at | criteria 是验收标准列表，每条形如 `{id, text(EARS), check_ids[]}`。areas 是预计改动的路径，用于冲突检测 |
| `runs` | id, task_id, kind(design/dev/verify/integrate/spike/knowledge/setup), bot_id, space_id, engine, state, attempt, started_at, heartbeat_at, ended_at, outcome, result(json), usage(json) | 一个任务会有多次运行 |
| `artifacts` | id, run_id, kind(screenshot/prototype/log/report/diff), path, sha256, size, meta(json) | 文件存在控制面的数据目录里，按内容寻址 |
| `check_results` | run_id, check_id, criterion_id, status(pass/fail/error/baseline_fail/skip), summary, artifact_ids | 验收运行的逐项结果 |
| `prototypes` | id, task_id, version, artifact_id, state(draft/approved/rejected), feedback | 设计原型，存在控制面本地，不进 git |
| `milestones` | id, project_id, title, state | 你批量验收的单位 |
| `decisions` | id, project_id, task_id, question, options(json), recommendation, choice, rationale, rejected(json), state(open/answered/defaulted), default_action, deadline_at, write_back(bool) | 需要你拍板的事。answered 之后可以写回仓库 |
| `debts` | id, project_id, task_id, kind, text, state(open/cleared) | 「带标记放行」留下的欠账 |
| `usage_ledger` | id, project_id, bot_id, run_id, kind, engine, tokens_in, tokens_out, cost, seconds, at | 记账：能算钱的就记钱，算不了的就记次数和时长。kind：run（开发等运行）、pm（PM 自己的调用）、assist（辅助模型做的摘要和失败解释，engine 记模型名）|

### 2.3 对话和记忆

| 表 | 关键字段 | 说明 |
|---|---|---|
| `conversations` | id, kind(inbox/pm/group), project_id | 首页的每一行就是一个对话 |
| `messages` | id, conversation_id, author(user/pm/bot:<id>/system), kind(text/card/event), body, payload(json), refs(json), at | 卡片和事件带结构化的 payload，前端据此渲染 |
| `pm_state` | project_id, summary, summary_version, progress_log(最近 N 行), updated_at | 滚动摘要和进度日志 |
| `pm_summaries` | project_id, version, summary, at | 历史版本，用来回溯 |
| `constraints` | id, project_id, text(原话), source_msg_id, state | 你原话说过的约束，永远不做摘要 |
| `rule_proposals` | id, project_id, text, evidence(json), state | 复盘得出的纠偏规则提议；你批准后转成知识提案 |

### 2.4 知识（仓库里的 `.cadora/`）

```
.cadora/
  direction.md            方向（沿用 AEL 格式）
  specs/**.md             规范，front matter 里的 paths 决定适用范围（沿用 AEL）
  design/**.md            设计规范：颜色、间距、组件、交互约定
  decisions/*.md          决策：选了什么、否了什么、为什么
  rules/*.md              纠偏规则（来自复盘）
  recipes/verify.yaml     验收配方（§6）
  recipes/prepare.yaml    开发运行的准备步骤（§5.2）
  recipes/env/<profile>.yaml   空间环境配方（按空间的 profile 区分，不含密钥）
```

目录名 `.cadora` 通过 `brand` 包取得，读取时也认别名。

**镜像**：每次运行开始时，空间把基线 commit 上的 `.cadora/` 打包上传，控制面按内容寻址存成快照（沿用 AEL hub 的快照机制）。PM 和 context 组装读的都是这份镜像。

**写回**：被批准的知识提案（规范更新、纠偏规则、需要写回的决策）累积起来，由一个 `knowledge` 任务在空间上提交到分支，然后走正常的合并队列。这里不再沿用 AEL 那套「sync 时把内容写进各个 checkout」的做法：知识变更和代码变更走同一条 git 路径。写回没完成只记一条欠账，不影响原任务完成。

## 3. 任务状态机

### 3.1 状态

```
triage ──► designing ──► awaiting_approval ──► ready ──► contracting ──► developing
  │             ▲                │                ▲                          │
  │             └── 修改意见 ────┘                │                          ▼
  └──（跳过设计）─────────────────────────────────┘                     verifying
                                                   ▲                         │
                                                   └──── 打回 rework ◄───────┤
                                                                             ▼
                                                    done ◄── integrating ◄── awaiting_merge
另有：parked（停在原地等待，带原因）、canceled
```

| 状态 | 中文 | 由谁推进 |
|---|---|---|
| triage | 待分诊 | PM |
| designing | 设计中 | 设计运行 |
| awaiting_approval | 原型待确认 | 人 |
| ready | 待开发 | 调度器（先过 DoR 检查） |
| contracting | 开工合约 | 开发运行提交计划，由规则或验收 bot 批准 |
| developing | 开发中 | 开发运行 |
| verifying | 验收中 | 验收运行 |
| awaiting_merge | 待合并 | 人或自动 |
| integrating | 合并中 | 合并运行 |
| done | 已完成 | 先过 DoD 检查 |
| parked | 停在原地 | 带原因，见 §3.3 |

spike 任务走的是 `triage → developing（产出决策笔记）→ awaiting_approval（你选方案）→ done`，然后 PM 再把选定的方案拆成开发任务。

### 3.2 检查结果：四种

每个关口（DoR、合约、DoD、合并前）都会跑一组检查，每项检查只有四种结果：

```go
type Outcome int // Pass, AutoFill, Flag, Stop
type CheckResult struct {
    Name    string
    Outcome Outcome
    Detail  string
    Fix     func(*Task) // 只在 AutoFill 时使用：由系统补齐
}
```

- 只要有一项是 **Stop**，任务就转入 `parked`，并写明原因。只有以下两类检查允许返回 Stop：
  - 「会把没有通过验收的代码合进目标分支」
  - 「超出额度或预算」
- 有 **AutoFill** 的项，先补齐，再继续往下走。
- 有 **Flag** 的项，记成 `debts` 欠账，任务继续往下走。

以 DoR 为例：

| 检查项 | 不满足时 |
|---|---|
| 有验收标准 | AutoFill：PM 生成一份，标上「自动生成」 |
| 每条验收标准都有对应的检查 | Flag：这条先由验收 bot 用 LLM 判定，同时记一条欠账「补脚本」 |
| 依赖已完成 | 不属于检查：调度器先不派这个任务，任务状态保持 `ready` |
| 需要的设计稿已批准 | 不属于检查：任务还停在 `awaiting_approval`，进不了 `ready` |
| 已链接相关规范 | AutoFill：按 areas 自动匹配 |

### 3.3 不会卡死：每个非终止状态都有出口

| 状态 | 超时（默认值，可配置） | 自动出口 |
|---|---|---|
| triage | 30 分钟 | PM 再试一次。还不行就转成一项决策交给你，同时附上 PM 的草稿 |
| designing / developing / verifying / integrating | 由运行的心跳决定 | 运行失联后回收，重新排队，`attempt+1`。连续失联 3 次，就换空间或者换 bot |
| contracting | 15 分钟 | 合约一直没人批，就按规则自动批准，并记一条欠账 |
| awaiting_approval / awaiting_merge | 按项目设置 | 默认一直等，但不阻塞其他任务。可以设成超时后按推荐方案执行 |
| rework 达到上限 | — | 转成 spike，或者转成一项决策（换方案 / 继续 / 取消），给出推荐方案，你点一下就执行。不需要你写复核材料 |
| parked（额度） | 到 `limited_until` | 自动恢复成原状态，重新派工 |
| parked（预算） | 不设超时 | 转成一项决策：加预算 / 取消 |

**人工操作永远可用**：在任何状态下，你都能执行「重试 / 跳过此步 / 取消 / 改派」，不需要先满足什么前置条件。

### 3.4 运行的状态

```
queued → assigned(space) → running → succeeded | failed | lost | suspended(quota) | canceled
```

- 运行期间，日志和事件的上报本身就充当心跳。超过 `2 × 心跳间隔` 没有消息，就判定为 `lost`。
- 空间重连时，要上报自己手上还在跑的运行。控制面已经判为 lost 的那些，会让空间直接杀掉，空间不需要先确认。
- 引擎上报额度用尽（`quota_exhausted`）时，运行转为 `suspended`，同时更新 `engine_accounts.limited_until`。

## 4. 调度

调度器是一个纯函数：`Plan(snapshot) []Assignment`。下面这些时机会重新跑一次：任何状态变化、空间上线或下线、额度恢复，以及每分钟一次兜底。

处理顺序：

1. 按优先级、里程碑和创建时间排序，取出待执行的运行，包括：ready 状态的任务要开的开发运行、待验收、待设计、合并队列的队首。
2. **WIP 和人力上限**：如果等你处理的事项（原型待确认、待合并、待决策）已经达到上限，就先不派「会产出新待审项」的运行（设计、开发），但验收和合并照常进行。
3. **冲突检测**：一个任务会改到的范围是它的 areas 加上之前几轮开发回报的改动文件。开发运行在两种情况下先跳过：
   - 和正在开发的任务（同样按 areas 加改动文件算）有重叠：写操作只走一条线。
   - 和正在自动合入的任务有重叠：自动合入指合并中，或者验收中且验收通过会自动合并（项目开了自动合并，或者是合并队列在修复的任务）。这时等它合进去再开工，从已经带着它改动的目标分支开始，免得合并时冲突。等你点合并的任务（待合并）不算，否则团队会卡在你的收件箱上，和它的冲突交给合并队列解决。

   合并队列修复用的开发运行不受这两条限制，它们也不占合并锁、不占合并队列。areas 在分诊时由 PM 估算，合约阶段再用开发计划里的文件列表修正。
4. **挑选 bot 和空间**：
   - bot 的角色要匹配，并且处于启用状态。
   - 空间要满足：已分配给这个项目、负责对应角色、在线、有空闲槽位、标签满足任务需要（比如 `local-model`）、对应引擎可用并且没有被限流。
   - 同一空间被多个项目使用时，空槽按项目平均分：先给本空间占用较少的项目；占用相同则给当前可开工队列更早的项目。项目没有任务时，其可用份额可由有任务的项目借用；临时优先项目先参与分配。项目内仍按队列顺序挑任务。
   - 如果主引擎被限流而 bot 配置了备用引擎，就换用备用引擎。
5. **合并队列**：每个项目同时只允许一个正在执行的 `integrate` 合并动作；合并锁只在真正执行合并时持有，开发中、待验收、冲突处理中的任务不占锁、不占合并队列。多个任务同时满足合并条件时逐个合并，一个合并完成后（无论成功、冲突还是失败/取消）立刻释放锁给下一个可合并的任务。合并时的冲突由合并队列自己解决，不打回开发、不算打回次数，也不找你：
   1. **脚本**：空间合并时先自动处理机械性的冲突——rerere 重放仓库缓存里解过的同一处冲突；`go.sum` 取两边并集；`pnpm-lock.yaml` / `package-lock.json` 按合并后的 `package.json` 重新生成；两边都在同一处新增内容（祖先那里是空的）就两边都保留，目标分支的在前。最后这种可能合错，所以只在有验收配方时做，并且合并前跑检查（配方没写 `pre_merge` 就跑全部检查）。
   2. **原来的开发 bot**：剩下的冲突（合并时或开发运行开工前同步目标分支时出现的）直接交回任务原来的开发 bot：PM 在群聊里 @ 它，派工说明写明冲突文件和解决方向（保留目标分支上的改动，再接上这个任务的改动；需求互相矛盾时不硬合，写清矛盾）。开发运行开工前先把最新的目标分支合进任务分支，冲突标记就在要改的文件里。
   
   解完后重新验收，通过就直接合并，不用你再点一次（你已经同意过合并）。冲突处理期间任务不占合并锁也不占合并队列，其他已就绪的合并任务可以继续合并。合并队列修复次数单独计数（`conflict_count`），同一个任务交回处理 3 次还合不进去就不再自动重试，停下来发决策卡片给你，写明冲突文件、已试次数和可选处理方式（再自动处理一轮，或取消任务）；修复用的开发运行不计入任务的运行次数上限。其他原因的合并失败（比如直接推送时目标分支刚好又动了）自动重试，3 次后才停下。

内置的 Policy 就是上面这套规则。Policy 这个扩展位允许整体替换它，或者只替换其中的排序步骤。

## 5. 空间节点协议

只做三件事：**领一个运行、回传日志和事件、回报结果**。全部基于 HTTPS 短连接，加上长轮询，能穿过各种代理。

| 请求 | 作用 |
|---|---|
| `POST /space/v1/hello` | 上报版本、探测结果（CPU、内存、docker、浏览器、CLI 是否已登录，工作目录和仓库缓存的磁盘占用）、当前还在跑的运行、留着的工作目录。返回配置、需要杀掉的运行、可以删掉的工作目录（任务完成或取消的全部运行；进行中的任务除最近一次以外的运行）。空间另外删掉超过 7 天的工作目录，删后在仓库缓存上 `git worktree prune` |
| `POST /space/v1/next` | 长轮询 30 秒，返回一个运行的完整说明（见下），或者 204 表示暂时没有 |
| `POST /space/v1/runs/{id}/events` | 批量上报日志片段、进度、用量，以及引擎事件（比如额度用尽）。返回 `{cancel: bool}` |
| `PUT  /space/v1/runs/{id}/artifacts/{name}` | 上传产物：截图、原型、报告 |
| `POST /space/v1/runs/{id}/result` | 回报最终结果 |

没有 lease，没有指纹，也没有续约。控制面根据「运行最后一次上报事件的时间」判断它是不是还活着。

**认证**：`cadora space join <url> --token <一次性邀请码>` 用邀请码换取长期的空间 token。控制面只保存这个 token 的哈希。

### 5.1 运行说明（控制面 → 空间）

```json
{
  "run_id": "R-381", "kind": "dev", "task_id": "T-12",
  "repo": {"url": "...", "base_sha": "abc123", "branch": "cadora/T-12", "target": "main"},
  "engine": {"name": "codex", "model": "...", "limits": {"max_minutes": 60, "max_turns": 80}},
  "brief": "...（渲染好的派工说明，见 §7.3）",
  "files": {"prototype/": "artifact:sha256:...", "verify.yaml": "..."},
  "env_recipe": "recipes/env/vps.yaml",
  "secrets": {"DATABASE_URL": "..."},
  "callbacks": {"token": "run-scoped-token"}
}
```

### 5.2 空间上的执行器

1. **准备**：
   - 每个项目在空间上保留一份裸仓库缓存，先 fetch。
   - 在 `base_sha` 上建一个 worktree，切到任务分支。
   - 运行目录放在 `<数据目录>/runs/<id>/`，里面有 `brief.md`、`result.json` 和 `artifacts/`，不放进 worktree。
2. **环境**：执行环境配方里的 setup 步骤。配方的哈希没变，就跳过已经做过的步骤。
   - 开发运行：仓库里有 `.cadora/recipes/prepare.yaml`（格式同验收配方的 `setup`，可加 `timeout` 单步秒数、默认 900，和 `env`）时，启动引擎前在工作目录里按顺序执行。每条命令、输出和环境变量都写进运行日志；某步失败（退出码非 0、超时、启动不了）整次运行失败，结论里写明是哪条命令、为什么。
   - 复用上次的工作目录时，`prepare.yaml` 和所有已提交的锁文件（`package-lock.json`、`pnpm-lock.yaml`、`go.sum` 等）都没变就跳过；上次没准备成功或有变化就重跑。指纹记在 `reuse.json` 的 `prepared` 里。
3. **隔离**：
   - 每次运行单独一个进程组。
   - Linux 上用 `systemd-run --user --scope -p MemoryMax=…` 限制内存（没有 systemd 时退回成只用进程组）。
   - 以后可以选择改用容器或独立的系统用户。
   - 清理时只杀本次运行的进程组。
4. **执行**：交给对应的 Engine 或 Verifier。
5. **回报**：
   - agent 在运行过程中可以调用 `cadora run note|ask|done`，凭运行令牌回报。这些调用经由空间进程转发给控制面。
   - 如果 agent 没有调用 `done`，执行器就从 `result.json`、git 状态和引擎的最终输出里自己拼出结果。
6. **收尾**：
   - 开发运行由执行器负责 push 任务分支，agent 不能碰其他分支。推送用的凭据只在空间本地。
   - worktree 保留 N 天，方便排查问题。

## 6. 验收

### 6.1 验收配方 `.cadora/recipes/verify.yaml`

```yaml
build: ["pnpm install --frozen-lockfile", "pnpm build"]
services:                           # 每个服务一个端口：{{port}} 是第一个的，{{port:<名>}} 是任意一个的；
  - name: app                       # 命令和验收 bot 拿到 $PORT_<名>、$BASE_URL_<名>
    start: "pnpm preview --port {{port}}"
    health: "http://127.0.0.1:{{port}}/healthz"
  - name: api
    start: "./server --addr 127.0.0.1:{{port:api}}"
    health: /healthz
checks:
  - id: unit
    kind: script
    run: "pnpm test"
  - id: checkin-avatar
    kind: playwright
    script: "verify/checkin.spec.ts"
    criteria: ["C1", "C2"]          # 对应任务验收标准的编号；没写的检查只当通用检查
    viewports: [375, 1280]
  - id: api-health
    kind: http
    request: "GET /api/checkin/today"
    expect: {status: 200, json_has: ["avatar_url"]}
screenshots:
  - {name: checkin, url: "/checkin", viewports: [375], states: [empty, loaded, error]}
pre_merge: [unit, api-health]        # 合并前重跑的子集
forbidden_paths: [artifacts/, docs/screenshots/]   # 任务产物，永远不进仓库；不写默认 [artifacts/]，写 [] 关闭
```

**任务产物不进仓库**（所有接入的项目都适用）：截图、日志、patch、临时检查脚本是关于这次运行的证据，不是项目的一部分。三道关：

1. 空间给每次引擎运行一个仓库外的目录，放在环境变量 `CADORA_EVIDENCE_DIR` 里，派工说明要求过程产物放那里、不要提交。
2. 准备工作区时，把配方里的 `forbidden_paths` 写进仓库的 `info/exclude`：执行器自动提交（`git add -A`）和 agent 的普通 `git add` 都不会收进这些路径下未跟踪的文件。
3. 合并检查拒绝在这些路径下新增或修改文件的分支（只删除的放行，方便清理），不管目标分支是哪个；配方从目标分支读，agent 改不了。

**修配方的任务不能被旧配方卡死。** 检查按目标分支的配方跑，但有三种情况换成任务自己的写法（都要人确认合并）：目标分支的配方读不了、它的服务起不来、任务改的那项检查在目标分支的写法下跑不完。检查的 `timeout` 只用来防卡死，不当性能要求：没跑完的检查不算通过，时限太紧会把所有任务一起拦下。

**验收 bot 觉得漏掉的场景只记成欠账，不建任务。** 以前由 PM 逐条决定要不要补，结果每个补用例的任务验收时又提出新的场景，一天长出几十个（2027-01-01）。

### 6.2 验收运行的流程

1. 构建一次，然后启动服务。
2. 跑确定性检查：脚本、HTTP 和 Playwright。这一步不花 token。
3. **对比基线**：同一个基线 commit 加同一份配方，基线结果只跑一次，之后缓存。基线上就已经失败的检查，结果记为 `baseline_fail`，单独列出来，不算在这次改动头上。
4. **对比设计稿**（如果有原型）：先用 Playwright 在原型和实现上取同样的关键元素和状态，做确定性比较。再把同一视口下的两张截图并排存为产物。
5. **验收 bot 判定没有检查的标准**：验收 bot 的引擎是 agent（Claude Code、Codex 等，不是「脚本」）时，没有对应检查的验收标准交给它逐条判断。空间在检查跑完、服务还开着时，以只读方式运行引擎（和调查一样：只能看、只能往输出目录写，改动会被丢弃），它拿到每个服务的地址（`$BASE_URL`、`$BASE_URL_<服务名>`），用 curl、Playwright 截图或读代码取证，写 `verdict.json`：每条 `pass`（附依据和证据）/ `fail`（附现象，打回给开发 bot）/ `unverified`（拿不到证据，不猜）。证据截图挂在结果卡片上。
   - 没有被任何检查或验收 bot 证明的标准记为**未验证**（`unverified`），不再是「建议通过」：任务照样进入待合并，但卡片标黄写明「N 条验收标准没有被验证」，**即使开了自动合并也不会自动合并**，等你确认。
   - 验收 bot 是「脚本」引擎时不做这一步，没有检查的标准都是未验证。
   - 检查失败时，模型仍会写一两句人话解释原因挂在卡片上。
6. 输出结构化结果：每条验收标准的状态，加上一句话结论，例如「12 项通过，1 项基线失败」。打回时，开发 bot 收到的是这份结果，不是对话记录。

**校准**：你在里程碑验收时推翻的判定，会存成校准样本。每次更新验收 bot 的 prompt 之前，先拿这些样本回放一遍。

### 6.3 用例脚本：怎么证明做好了

不看代码，照用户的操作做一遍，看结果。全程只有一个脚本：

1. **PM 写用例**，一句人话：做什么，应该看到什么。写不出能看到的结果，就没说清楚。PM 不写脚本。没有行为变化的任务（重构、文案）写明原因，跳过。
2. **先复现**（修问题的任务）：开发前面自动加一个复现任务。验收 bot 把用例写成脚本（`usecase/run.sh`），空间在现在的代码上亲自跑一遍。没复现出来就不开发：PM 改用例或停下；缺账号、密钥这类只有人能给的，直接找人。
3. **开发改代码**，改不了脚本。新功能没有东西可复现，脚本由验收 bot 在验收时写，并在改动前的代码上跑一次，确认以前做不到。
4. **验收跑同一个脚本**。退出码 0 是做到了，1 是没做到；其他都算脚本或环境出错，不算到改动头上。
5. **合并后再跑一次**，过了 PM 才说「可以了」。
6. **每天重放**。以前好的现在坏了，PM 直接建修复任务，用同一个脚本。行为有意改了，就由 PM 停用它。

脚本只能连真实后端；自己写的假服务只证明代码自洽。项目不需要额外准备环境：配方能启动什么，就在什么上面验，跑不起来会在第 2 步停下。代码在 `internal/store/usecase.go` 和 `internal/space/usecase.go`。

### 6.4 空间的浏览器

空间每小时真的打开浏览器截一次图。连续两次失败就上报：要用浏览器的验收、设计和复现先等着，PM 只说一次，修好后自动继续。

**环境检测的结果不能过期还挂着。** 检测失败的项隔 20 秒再试一次，两次都失败才上报；有失败项时每 10 分钟自动重查（平时 6 小时）。项目检测和空间自检共用同一份浏览器结果，点「重新检查」通过后，等浏览器的任务就放行。全部恢复后，因验收环境停在这台空间上的任务自动重新验收，每个任务只自动一次，避免环境时好时坏时反复空跑。

**包管理器要真的能跑。** PATH 里第一个 pnpm、yarn 可能是坏的（启动脚本还在，程序没了）。空间逐个试 PATH 里的，都不行就用 corepack 或 npm 自己装一份，放进数据目录的 `space/bin` 并排在 PATH 最前，检测、开发和验收用的是同一个。

### 6.5 规则的上限

教训的结局是改代码、加自动检查，或者明确不管，不是多写一条规则。新规则必须带着能跑的检查，项目自己的规则最多 30 条。合并、改写、退休已有规则由 PM 直接做，不用人批准。

## 7. PM bot

### 7.1 什么时候调用 PM（LLM）

| 触发 | 调用 PM 吗 |
|---|---|
| 你在 PM 对话里发消息 | 调用 |
| 有新需求进入分诊 | 调用 |
| 原型通过了，要拆成开发任务 | 调用 |
| spike 结束，要整理选项 | 调用 |
| 任务完成，要回报给你 | 他的消息引出的任务（PM 建的）走到结束、停下、转决策或取消时调用一次，回报结果（§7.6）；其他任务仍由模板生成卡片 |
| 调查结束 | 不调用。结论由调查 bot 写，控制面按模板发卡片并分流建议（§7.8） |
| 验收失败、打回、超时、额度、调度 | 不调用。全部由规则处理 |
| 每日简报 | 用模板汇总数据，再调用一次便宜模型写成一段话（可以关闭） |
| 每周复盘，提出纠偏规则 | 每周调用一次 |

### 7.2 每次调用的上下文（scope §7）

```
[固定前缀]   角色 + 规则 + 方向（direction.md 摘要）+ 已接受的纠偏规则标题    ← 可以命中 prompt cache
[状态快照]   进行中的任务、等你处理的事项、未结决策、约束原话、最近的进度日志  ← 从数据库渲染
[滚动摘要]   pm_state.summary（约 1–2k token）
[最近消息]   最近 10–20 条
[工具]       见下表
```

**工具**（PM 只能通过工具改动状态）：

| 工具 | 作用 |
|---|---|
| `list_tasks` / `get_task` / `get_run_result` | 读取 |
| `read_knowledge(id)` / `search_knowledge(q)` | 读规范、决策全文 |
| `create_requirement` / `create_tasks` | 分诊、拆分任务（附验收标准和 areas） |
| `request_design(task)` / `start_spike(...)` | 让任务进入设计环节，或者发起一次 spike |
| `record_constraint(原话)` / `record_idea` | 先抽取，再摘要 |
| `ask_decision(question, options, recommendation)` | 发起一项决策，交给你选 |
| `propose_knowledge(kind, path, content)` | 提议更新规范、设计规范或规则，等你确认 |
| `propose_setting(key, value)` | 提议修改项目设置（例如「验收放到 Mac 上」），等你确认后生效 |
| `reply(text)` | 回复你 |
| `start_investigation(question, hints, images, space, follow_up)` | 发起调查或接着查（§7.8） |
| `remember(text, tags)` / `recall(query)` | 记下、查找项目记忆里的事实（§7.7） |

「先抽取，再摘要」体现在两处：PM 在同一次调用里通过 `record_*` 和 `ask_decision` 这类工具，把约束和决策写进表里。摘要器只处理剩下的内容。

### 7.3 派工说明（交给开发、设计、验收 bot）

派工说明由模板渲染（Template 扩展位），内容是固定的这几块：

```
任务：标题、背景（需求原文和 PM 的说明）
验收标准：C1…Cn（EARS 句式）
设计稿：prototype/（如果有）以及设计规范
相关规范：按 areas 匹配，在篇幅预算内给全文，超出部分只列标题（沿用 AEL context 的排序和预算）
约束：项目里的约束原话 + 相关的纠偏规则
环境：怎么构建、怎么启动、坑点（来自环境配方）
回报方式：cadora run note/ask/done；只改任务分支；不要发确认类消息
上一次的失败报告（如果这是一次打回后的运行）
```

### 7.4 滚动摘要

满足以下任一条件时触发后台重写：未摘要的消息超过 30 条、有任务或决策关闭、到了每日简报的时间。

- 重写由 Provider 里配置的「便宜模型」完成。输入是旧摘要、新消息和状态快照，输出新摘要。
- 输出中如果出现决策或约束，要回头核对：表里没有的，转成一个提议给你确认，摘要本身不承载这类信息。

### 7.5 收件箱 bot

- **平时不调用 LLM**：收件箱只是一个查询视图，内容包括各项目等你处理的原型、合并、决策、欠账，以及额度告警、空间离线。每一条都带有能直接执行的操作。
- **你和它对话时**才调用 LLM。它能用跨项目的只读工具。需要动具体项目的事，它会转给对应项目的 PM，比如：「已转给项目A的 PM：……」。

### 7.6 回报：他问的事有下文

PM 因为他的一条消息建了任务，这件事就要有下文：任务做完、停下、转成决策或被取消时，PM 回到当时的对话里说一声结果。

- 任务记下来源：`origin_msg`（他的那条消息）和 `origin_conv`（对话）。PM 用 `create_tasks`、`start_investigation` 建的任务都会记；他在看板上手动建的不记。
- 检测走规则，不靠模型：后台每轮扫一遍有来源的任务，状态进入 `done`、`parked`、`canceled`，或有未结决策挂在任务上，且和上次回报时的状态不同，就给 PM 排一次回报。
- 父子任务：完成只在顶层回报一次（父任务收尾时）；子任务停下或转决策单独回报，因为这需要他处理。
- 回报时 PM 拿到：他的原话、任务结果（摘要、停下的原因、最近的失败报告）、当前的项目状态。如果结果正好回答了他当时的问题，直接回答；没有值得说的就回复 `SKIP`，什么都不发。
- 回报不显示进度行，消息用一段话，最多附下一步建议。

### 7.7 项目记忆

他随口说过的事实，以后要能用上。比如「companion-chat 部署在腾讯云那台，docker compose 在 /srv/companion」。之后说到「线上」，PM 和调查 bot 都知道指的是哪里。

- 约束表扩成记忆表：`kind` 为 `constraint`（他的约束原话，原有含义不变）或 `fact`（事实）；`status` 为 `active` 或 `suggested`（调查 bot 提议、等他确认）；带 `tags`，便于查找。
- PM 工具：`remember(text, tags)` 记一条事实；`recall(query)` 按关键词查。约束仍然每次全部放进上下文；事实只放最近的 15 条，更多的用 `recall` 查。
- 只存在控制面数据库里，不进仓库（里面可能有机器地址）。密钥、密码、令牌不记：PM 的规则里写明，`remember` 也会拒绝明显像密钥的内容。
- 知识页上可以查看和删除；`suggested` 的可以确认。

### 7.8 调查

他说「任务面板怪怪的」「我老是加载超时，分析下」这类话时，要有人去现场看，拿证据说话，再决定改什么。调查交给开发 bot 的引擎（Claude Code、Codex 等）在空间上跑，PM 只负责发起和转交，它用的便宜模型不写分析。

**发起**：PM 调 `start_investigation(question, hints, images, space)`。`question` 是他的原话；`hints` 是 PM 用 `recall` 找到的相关记忆；`space` 是从记忆中知道的那台机器（按名字或 label，不填就由 bot 池决定）。这会建一个 `kind=investigate` 的任务，由开发 bot 池接。

**任务状态**：`ready → investigating → done`。运行失败就回到 `ready` 重试，沿用单任务运行次数上限，到上限转决策。

**空间上的执行**（`internal/space/investigate.go`，照设计运行的做法）：
1. 准备目标分支的只读工作区，建运行目录 `investigation/` 和其中的 `evidence/`，下载附件（他贴的截图）。
2. 用调查说明启动引擎，引擎以只读权限运行：
   - Claude Code：`--permission-mode dontAsk` 加 `--allowedTools` 白名单。白名单包括读文件和搜索；只读命令，如 `cat`、`grep`、`ps`、`df`、`journalctl`、`docker logs/ps/inspect`、`curl`、`git log/show/diff`；`node`（跑 Playwright 脚本）；写文件只允许写到运行目录。
   - Codex：`--sandbox workspace-write`，工作目录设为运行目录，打开网络；仓库在沙箱里可读。
   - 其他引擎（OpenCode、Antigravity、自定义 CLI）：只能靠说明约束。
   - 白名单拦得住大多数误操作，但 `node`、`curl` 这类命令本身足以做更多事。生产机器上真正的保护是让空间以低权限用户运行（以后的「只观察空间」）。
3. 引擎写出 `investigation/report.json` 和 `evidence/*`。
4. 空间校验 report 的格式，丢掉对仓库的改动，上传证据（最多 20 个文件，每个受产物大小限制），连同 report 一起交回。

**调查说明**（模板）：问题（原话）、已知线索（记忆、附件路径）、代码位置；证据按顺序找：他给的 → 这台机器上能看到的 → 从外部复现（curl、浏览器）→ 读代码推断。拿不到关键证据不要猜，写进 `need_evidence`。不要改仓库，不要重启、删除或修改任何服务和文件。

**report.json**：

```json
{
  "conclusion": "写给他的几句话：发现了什么、原因、建议",
  "evidence_level": "user | machine | external | code",
  "evidence": [{"file": "evidence/x.png", "note": "说明"}],
  "proposals": [{"title": "", "brief": "", "criteria": ["当……时，应……"], "areas": [], "confidence": "high | low"}],
  "questions": [{"question": "", "options": [{"label": "", "detail": "", "recommended": true}]}],
  "need_evidence": ["要什么、怎么拿"],
  "memories": ["新发现、以后用得上的事实"]
}
```

`evidence` 和 `journey.steps` 的每一项都要写成对象。写成字符串时不丢报告：证据的文字读成 `note`（只有一个 `evidence/` 路径时读成 `file`），步骤的文字读成 `step`、状态留空，不算通过。其他对不上的结构和不合法的 JSON 仍然报错。

**结果的去向**（控制面按规则处理，不调 PM）：
- 在发起的对话里发一张调查卡片：结论原文、证据级别、证据（截图直接显示，文本可展开），以及下面各项的去向。
- `confidence=high` 的建议直接建任务（来源沿用这次调查，做完后 §7.6 会回报）；`low` 的每条转成一项决策：「建任务 / 先不做」。
- `questions` 转成决策。
- `need_evidence` 不为空时，卡片上写明要什么。他补的内容发给 PM，PM 用 `start_investigation(follow_up=任务号)` 续查：同一任务回到 `ready`，补充内容写进说明，引擎接着原来的会话继续（支持的引擎）。
- `memories` 作为 `suggested` 记忆，等他确认。
- 调查任务随后转为 `done`。

**这一版不做**：一次调查跨多台机器、浏览器 MCP、只观察空间（标签和低权限部署说明）、定时调查（如 issue 分诊）。

## 8. 设计 bot

1. 设计运行拿到的输入：需求、设计规范、现有页面的截图（可选，由验收配方里的 screenshots 现截）。
2. 产出写进运行目录的 `prototype/`，包括 `index.html`（可交互）和 `notes.md`（设计说明，以及对设计规范的更新提议）。
3. 执行器在同一个空间上，用 Playwright 对原型截关键状态的图，然后连同原型一起上传。
4. 控制面通过 `/proto/<id>/` 提供原型预览。原型放在 sandbox iframe 里，并设置严格的 CSP，避免原型里的脚本碰到控制面的 Cookie。
5. 你在手机上看原型，可以点「通过」，或者写修改意见（会触发新一版原型）。通过后：
   - PM 把它拆成开发任务。
   - notes.md 里的设计规范更新提议进入知识提案。

## 9. 扩展位和插件

### 9.1 Go 接口（内置和插件共用）

```go
type Engine interface {
    Describe() EngineInfo                               // 名称、支持的模型、能力
    Detect(ctx context.Context) Availability            // 是否安装、是否登录
    Start(ctx context.Context, inv Invocation) (Session, error)
}
type Session interface {
    Events() <-chan EngineEvent // text / tool / usage / quota_exhausted{reset_at} / error
    Wait() (EngineResult, error)
    Cancel() error
}

type Verifier interface {
    Kind() string                                        // script / http / playwright / llm / …
    Run(ctx context.Context, step Step, env VerifyEnv) StepResult
}

type Provider interface {     // OpenAI 兼容的对话接口 + 工具调用
    Chat(ctx context.Context, req ChatRequest) (ChatResponse, error)
}
type Channel interface {
    Start(ctx context.Context, in chan<- Inbound) error  // 外部消息进入
    Send(ctx context.Context, out Outbound) error        // 文本、卡片、按钮
}
type Notifier interface { Notify(ctx context.Context, n Notice) error }
type Policy   interface { Plan(s Snapshot) []Assignment }
type Template interface { Render(kind string, data any) (string, error) }
```

扩展位分别跑在哪一侧：Engine 和 Verifier 跑在**空间**上；Provider、Channel、Notifier、Policy、Template 跑在**控制面**上。

### 9.2 外部插件

- **清单** `plugin.json`：

```json
{
  "name": "engine-gemini", "version": "0.1.0",
  "slot": "engine", "side": "space",
  "protocol": 1,
  "command": ["./engine-gemini"],
  "permissions": {"network": true, "secrets": ["GEMINI_API_KEY"]},
  "config_schema": {"type": "object", "properties": {"model": {"type": "string"}}}
}
```

- **协议**：JSON-RPC 2.0 over stdio，消息用 `Content-Length` 分帧（同 LSP）。
  - 握手：`initialize{protocol, config, grants}` 返回 `{protocol, capabilities}`。协议版本不兼容时拒绝加载，并把原因展示给你。
  - 方法名按扩展位分组，和 Go 接口一一对应。例如 `engine.detect`、`engine.start`、`engine.cancel`；`engine.event` 是插件发给宿主的通知。最后用 `shutdown` 结束。
  - 方法名里不出现产品名。
- **宿主**：`internal/plugin` 为每个插件包一层适配器，让它实现上面的 Go 接口，所以对调用方来说，内置实现和插件没有区别。插件进程崩溃后会自动重启，重启有次数上限；超过上限就把这个插件标为不可用，并在收件箱里提示你。
- **安装**：`cadora plugin add <路径|git URL>`，安装到数据目录的 `plugins/` 下。插件属于空间侧时，由控制面把它下发到相关空间，或者你在空间上单独安装。
- **MVP 验证**：要有一个示例 Engine 插件，用脚本模拟一个 agent，从安装到运行完整跑通。

## 10. 额度和预算

- 各个引擎适配器负责把 CLI 的输出归类成 `quota_exhausted{reset_at}`。各家 CLI 的具体报错格式，要在实现阶段对照实际输出整理。识别不出 reset_at 时，默认等 1 小时，再用一次很小的试探运行确认额度是否恢复。
- 预算有三个层级：
  - **任务上限**：最多几次运行、总时长、费用。
  - **bot 每天的上限**。
  - **项目每天的上限**。
  
  超出上限时返回 Stop，任务进入 parked，同时生成一项决策：加预算还是取消。
- 用量统计：PM 和收件箱用 Provider，Provider 返回的 usage 记成费用；Engine 能拿到 usage 就记 token，拿不到就只记次数和时长。

## 11. 界面（React + Vite，PWA）

| 路由 | 页面 |
|---|---|
| `/` | 首页 bot 列表：收件箱、各项目的 PM、各项目组；带未读数和待处理数 |
| `/inbox` | 收件箱：上面是可以直接操作的待办列表，下面是和收件箱 bot 的对话 |
| `/p/:id/pm` | 你和 PM 的对话（文本消息加卡片） |
| `/p/:id/group` | 项目组：bot 卡片条 → 任务看板 → 时间线 |
| `/p/:id/task/:tid` | 任务详情：验收标准、运行记录、检查结果、截图对比、原型、决策 |
| `/p/:id/settings` | 项目设置：bot、空间分配、流程设置、预算 |
| `/spaces` | 空间：是否在线、探测结果、槽位、标签、邀请命令 |
| `/settings` | Provider、插件、密钥、通知 |
| `/proto/:id/` | 原型预览（sandbox） |

- 实时更新用 SSE，一条连接按订阅的对话和项目接收推送。收到推送后，让 TanStack Query 里对应的缓存失效并重新拉取。
- 移动端优先：卡片上的操作按钮放在拇指够得到的位置；一屏内就能看完里程碑清单并逐条确认。

### 11.1 前端技术栈

选 React 的理由：Cadora 自己就要靠 agent 来开发，而 LLM 写得最稳的前端组合就是 React + Tailwind + shadcn/ui。开源社区里能参与贡献的人也更多。放弃 AEL 的 Vue 组件，损失很小。

| 用途 | 选型 | 说明 |
|---|---|---|
| UI 组件 | shadcn/ui（底层 Radix UI） | 组件代码复制进仓库，想改就改 |
| 样式 | Tailwind CSS v4 | 设计规范里的颜色、间距等变量做成 CSS 变量，明暗两套主题 |
| 图标 | Lucide React | 按需引入 |
| 路由 | TanStack Router | 类型安全；每个路由按需加载代码 |
| 数据请求 | TanStack Query | 服务端状态的唯一来源，SSE 推送时让缓存失效 |
| 客户端状态 | Zustand | 只放纯界面状态：当前选中的 bot、抽屉开关、草稿 |
| 表单 | react-hook-form + zod | 用于设置页、bot 配置、验收标准编辑 |
| 动画 | Motion | 只用在必要的转场和反馈上，按需加载 |
| 长列表 | TanStack Virtual | 时间线、运行日志 |
| Markdown | react-markdown | 用于 PM 消息、规范、决策 |
| 提示 | sonner | shadcn 默认的 toast 组件 |
| 拖拽 | dnd-kit | 只用来调整任务优先级和顺序。**不能靠拖拽改任务状态**：状态只能由状态机推进 |
| 分栏布局 | react-resizable-panels | 只在桌面宽屏上使用（比如左边群聊、右边任务详情）；手机上不分栏 |
| 图表 | Recharts | 用于用量和花费统计；页面打开时才加载 |
| PWA | vite-plugin-pwa | 生成 manifest 和 service worker |
| 多语言 | i18next | 开源要面向中英文用户；文案从第一天起就不硬编码 |
| 测试 | Vitest + Playwright | Playwright 同时用于 Cadora 自己的端到端测试 |

**不用 Magic UI 和 Aceternity UI。** 它们是做落地页用的炫技组件，动画重、体积大、耗电。放在手机上频繁打开的工作台里，只会拖慢速度、分散注意力。以后做官网或落地页时再用。

**体积预算**：首屏 JS 压缩后不超过约 200KB，其余页面按路由拆分、按需加载。CI 检查体积，超出预算就报警。

## 12. 从 AEL 复用

| AEL 里的部分 | 做法 | 说明 |
|---|---|---|
| `internal/kb`（方向、规范、paths 匹配、lint） | **演进**成 `knowledge` | 加上 design、rules、recipes 三类；保留 front matter 和 paths 的规则 |
| `ael context` 的排序和篇幅预算 | **搬过来** | 派工说明里「相关规范」那一块就用它 |
| `hub` 的知识快照和提案 | **改造** | 快照机制保留；写回改为走 git 运行（§2.4） |
| `hub/auth`（会话、token 只存哈希） | **搬过来** | 加上空间 token 和运行 token |
| `release`（签名清单、升级） | **搬过来** | 名字改为从 brand 包读取 |
| `task`（状态机、领取、退回计数） | **只借概念** | 状态机重写：去掉领取和到期，加上 parked 和自动出口 |
| 看板前端（Vue 3） | **不用** | 前端改用 React（§11.1），只借用页面上的交互经验 |
| `migrate` | **不用** | |

## 13. 实施顺序

每个阶段结束时都要有能跑起来的东西：

| 阶段 | 内容 | 能演示什么 |
|---|---|---|
| M0 骨架 | brand、store、server、认证、Web 外壳、首页 | 能登录，能看到空的首页 |
| M1 空间和运行 | 节点协议、join、执行器、worktree、claude/codex 引擎、日志流 | 手动建一个任务，在 VPS 上跑出一个提交 |
| M2 流程 | 状态机、四种检查结果、超时出口、调度器、合并队列 | 任务自动走完开发、验收（脚本）和合并 |
| M3 PM 和对话 | Provider、PM 工具、context 组装、项目组时间线、收件箱 | 在手机上说一句话，任务就跑起来了 |
| M4 验收 | 验收配方、Playwright、基线、产物、LLM 解释失败 | 「12 项通过」加上截图 |
| M5 设计 | 设计 bot、原型预览、确认关口、按设计稿验收 | 带界面改动的需求完整走通 |
| M6 额度和预算 | 额度识别、挂起后续跑、备用引擎、预算 | 额度用尽后能自动续跑 |
| M7 插件 | 插件宿主、协议、示例 Engine 插件 | 外部插件从安装到运行跑通 |
| M8 吃自己的狗粮 | 接入 companion-chat，Mac 作为空间 | scope §14 的验收标准全部满足 |

## 14. 设计问题的结论

已定（2026-12-10）：
1. 前端用 React，技术栈见 §11.1。
2. 各家 CLI 的无头调用方式和额度报错格式，在 M1 对照当前版本逐一确认（待做）。
3. 空间侧插件第一版手动安装；由控制面下发以后再做。
4. 合并方式选 PR 时，GitHub token 放在空间上，控制面不碰 git 凭据。
5. 原型预览：第一版用 sandbox iframe 加独立 CSP（`/api/v1/prototypes/{id}/view`），做 SaaS 时再换成独立的源。
6. SQLite 用一个文件（`control.db`），WAL 模式。

## 15. 进度

| 阶段 | 状态 |
|---|---|
| M0 骨架 | 完成：单二进制（API + 内嵌前端）、SQLite 和迁移、登录（会话 + CSRF）、读接口和基础写接口、SSE 变更推送、demo 种子数据、空闲内存约 12MB。任务操作暂时直接改状态，M2 换成状态机 |
| M1 空间和运行 | 完成：邀请码接入（`space join`，令牌只存哈希）、节点协议 hello / next（长轮询）/ events / result、按项目分配和引擎可用性派工、槽位限制、每次运行独立 worktree 和进程组、超时停止、日志回传、提交并推送任务分支、额度用尽挂起并在重置后自动续跑、失联重排队（3 次后停下等人）、取消运行。claude 适配器已对照真实输出验证（Claude Code 2.1.327），一次真实运行 15 秒、约 $0.14；codex 适配器按文档实现，未验证。网页：生成接入命令、手动新建任务、运行日志。派工是简单的先到先得，真正的调度器在 M2；产物上传（截图等）在 M4 |
| M2 流程 | 完成：`internal/flow` 纯逻辑（四种检查结果、可以开工时自动补验收标准、验收判定、打回上限、调度规则）；调度器按依赖、改动范围重叠、等你处理的事的上限、每项目一次只合并一个来放行，主引擎不可用时换备用引擎；验收运行按目标分支上的 `.cadora/recipes/verify.yaml` 跑脚本检查（开发 bot 改不了自己的考题），没有配方时放行并记欠账；不通过时带失败报告自动打回，达到上限转成决策（推荐「再给 2 次机会」）；合并队列 rebase 到最新目标分支，目标分支动过时重跑 `pre_merge` 检查，冲突或检查失败自动打回，然后直接推送或用 gh 走 PR；任务操作（合并/打回/重试/跳过验收/取消）改为走流程；等你超过 24 小时按项目设置处理。真实跑通：Claude 开发 → 配方验收（中途配方写错，停下转成决策，修好后一键重试）→ rebase → 合并前检查 → 推送 main。未做：开工合约（M3 和 PM 一起做）；改动范围目前由 API 传入，PM 在 M3 估算；备用引擎还没有设置界面；PR 合并没有在真实 GitHub 上验证 |
| M3 PM 和对话 | 完成：Provider 扩展位（OpenAI 兼容客户端，含工具调用；没配置时用规则版 Mock，同样走工具调用，整条链路不依赖密钥），通过 `CADORA_PROVIDER_URL/KEY/MODEL` 切到真实模型；PM 按项目串行处理消息，上下文按 §7 组装（固定前缀、团队、进行中的任务、约束原话、待决策、进度日志、滚动摘要、最近 16 条消息），只通过工具改状态（看任务、建任务含验收标准和改动范围、记约束、提决策），每一步推进进度行，模型不可用时也给出人话回复；建的任务在群里 @ 派工；群里 @ 某个 bot 变成它当前任务的补充说明；收件箱 bot 汇总待办；滚动摘要累计 30 条后重写，旧版本保留。真实跑通：一句话给 PM → Mock 建任务 → Claude 开发 → 验收 → 合并到 main。已知问题：验收配方里 `criteria` 写的是任务内的编号，但配方是全项目的，跨任务会对错号（M4 改成由 PM 或验收 bot 按任务关联检查和验收标准）；PM 还不会根据你在决策卡上的选择继续行动；开工合约仍未做；真实模型只对着模拟的 OpenAI 服务测过 |
| M4 验收 | 完成：验收配方支持 setup、服务（空闲端口、`{{port}}`、健康检查、进程组收尾）、脚本检查、HTTP 检查（状态码、包含文本、JSON 字段）、Playwright 多宽度截图；截图作为产物上传到控制面，挂在结果卡片和任务页上。配方里只放全项目的回归检查，证明验收标准的检查跟着任务走（由 PM 或你写，开发 bot 改不了），修掉了 M3 的错号问题。失败的配方检查会在目标分支上复查，那边也失败的记为「基线失败」并留欠账（按目标提交和检查定义缓存）。验收失败后由模型写一两句人话解释挂在卡片上，判定始终由检查决定。你推翻验收（跳过验收、失败后再给机会）会存成校准样本。真实跑通：一句话给 PM → Claude 改首页 → 起服务、HTTP 检查、375/1280 截图 → 手机上看到真实截图 → 合并。未做：与设计稿的对比（M5，需要原型）；验收 bot 的 LLM 判定没有对应检查的验收标准（现在记为「建议通过」加欠账）；校准样本还没有用来回放检查 prompt |
| M5 设计 | 完成：PM 判断有界面改动时（项目开着设计环节、有设计 bot）先建设计任务，开发任务依赖它；设计 bot 在目标分支的只读工作区里看现有风格，把单文件可交互原型写到运行目录（不进仓库，改了仓库也会被丢弃），空间用自带的静态服务截 375/1280 图，原型、设计说明、截图作为产物上传；原型待确认时群和 PM 对话里出现带真实截图的卡片，收件箱有待办；你可以通过，或提修改意见（新一版带上你的意见和上一版文件）；通过后依赖它的开发任务带着原型文件开工；任务页按宽度把原型截图和实现截图并排对比。新项目默认带一个设计 bot。真实跑通：一句话 → Claude 设计 bot 出原型 → 手机上看原型、通过 → Claude 照原型实现 → 原型 / 实现对比 → 合并。未做：对照设计稿的自动检查（目前是并排给人看）；设计说明里的「设计规范更新」还没有进知识提案（知识层未做）；改动范围不随原型更新 |
| M6 额度和预算 | 完成（额度识别、挂起续跑、失联重排在 M1/M2 已做）：花费账本（每次运行按引擎报的折算花费和时长记账，PM 调用模型记 token，`CADORA_PROVIDER_PRICE` 设了单价就折算成钱），bot 的今日花费每天归零；项目每日预算是硬停止：用完后新的开发和设计暂停、验收和合并照常，收件箱出现「预算用完」，第二天自动恢复；单个任务的开发和设计运行次数有上限，到了转成决策（「再给 3 次」/取消）；空间页显示订阅窗口用量，超过 95% 且配了备用引擎时提前换用；bot 详情里可以设置备用引擎；金额统一为美元。真实跑通：Claude 运行记账 $0.18、窗口用量 60%，把预算调到 $0.10 后新任务停在队列里、收件箱提示。未做：bot 每日上限；多日的花费统计图；欠账的「派给 bot 补上」目前只是关掉提醒 |
| M7 插件 | 完成：插件宿主（独立进程、stdio 上的 JSON-RPC 2.0、Content-Length 分帧、协议版本握手），`plugin.json` 清单校验（内置引擎名保留、不支持的扩展位在安装时就拒绝），Engine 扩展位的插件适配（每次运行一个新进程、独立进程组、事件流、取消），权限按声明授予（插件只拿到声明过的密钥环境变量），`cadora plugin add/list/remove`、`cadora bot add`；空间启动时加载插件并把插件引擎上报给控制面，bot 可以选用；示例插件 `examples/plugins/engine-shout` 和协议文档 `docs/plugins.md`。验证：示例插件从安装到在空间上跑完任务、提交推送。未做：Verifier / Channel 等其他扩展位开放给插件；插件由控制面下发 |
| 知识层 | 完成：仓库 `.cadora/` 下的方向（direction.md）、规范（specs/）、设计规范（design/）、决策（decisions/）、规则（rules/），解析沿用 AEL 的 kb 包（front matter、作用路径、作废链）。空间在 hello 时按需把目标分支的知识快照发给控制面（合并后立刻刷新，其余 10 分钟确认一次）；开发和设计的派工说明带上适用的知识（规则总带，规范按改动范围匹配，设计规范给设计 bot 全文），有字数上限，超出的只列标题；PM 上下文带方向全文和其他知识的目录，新增 read_knowledge、propose_knowledge 两个工具，他说「以后都……」时记约束并提规则提案（Mock 也会）；设计 bot 笔记里的「设计规范更新」在原型通过时自动成为设计规范提案。提案进收件箱，批准后成为知识任务：空间提交文件、直接进合并队列（他已审过内容，不再验收）；他在知识页写的直接生效。前端：项目知识页（等批准的提案、方向、规则、规范、设计规范、决策、最近的提案、同步时间）和写一条的面板，群聊顶部入口。真实跑通：一句「以后都不要用系统弹窗」→ 收件箱「PM提议新规则」→ 批准 → 规则文件合并进仓库 main → 知识页刷新。未做：任务结束时的复盘（从打回原因自动提规则）；提案的修改（现在只能批准或不要，或者自己写一条覆盖） |
| M8 验收准备 | 完成（真实验收要你在 VPS、Mac 和手机上做，步骤见 docs/acceptance.md）：OpenCode 引擎（按文档实现，未对真实 CLI 验证）；PWA（manifest、图标、service worker：可加到主屏幕，断网时界面壳还能打开，API 不缓存）；一条命令安装：控制面自己提供 `/install.sh` 和各平台二进制（自身平台直接给，其他平台放 `<data>/releases`），邀请卡片给出 `curl …/install.sh \| sh -s -- space --invite … --name …`，下载、加入并注册开机服务；`cadora service install server\|space`（Linux systemd 用户服务并开启 linger，root 时为系统服务；macOS launchd，保留当前 PATH 以便找到引擎）；`scripts/release.sh` 交叉编译四个平台；`cadora knowledge import-ael` 把 AEL 项目的 .ael 知识复制到 .cadora（companion-chat 64 份、约 600KB，解析无问题）；companion-chat 验收配方草稿（docs/examples）。验证：两个空间并发开发、合并串行（`TestTwoSpacesSerialMerge`）；安装脚本从真实控制面下载安装；PWA 在 Chromium 里注册并离线打开；控制面空闲 RSS 13MB |
| 回报、记忆、调查 | 完成（§7.6–7.8）：PM 因他的消息建的任务记下来源（schema v30），后台每 20 秒检查一次，任务完成、停下、转决策或取消时 PM 回到原对话回报一次（只能查看，可以回 SKIP 不发）；PM 的回复规则改成先结论、再原因和下一步。约束表扩成项目记忆（约束 / 事实，事实带标签，调查建议的要他确认），PM 新增 remember、recall，上下文带最近 15 条事实，拒绝看起来像密码或密钥的内容；知识页可以确认和删除。调查是新的任务和运行类型 investigate：PM 用 start_investigation 发起（原话、线索、截图、指定空间、续查），开发 bot 的引擎在空间上的只读工作区里跑（Claude 用 dontAsk 加命令白名单，只能写输出目录，已对 2.1.327 实测；Codex 打开网络、输出目录可写；其他引擎只靠说明），交回 report.json 和证据；结论以调查卡片发回原对话，把握高的建议直接建任务，拿不准的和问题转决策，新事实等他确认；缺证据时他补充的内容让同一调查接着查（支持的引擎接着原会话）。空间版本升到 5（新增 investigate 特性，旧空间不会接调查）。未做：只观察空间（标签、低权限部署说明）、定时调查（issue 分诊）、一次调查跨多台机器 |
