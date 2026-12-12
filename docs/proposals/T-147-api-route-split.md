# 提案 T-147：internal/api/api.go 按模块拆分路由注册

- 状态：**待 PM 批准**（本任务只出方案，不改实现代码）
- 范围：`internal/api/api.go` 的 `Server.Handler`；顺带评估已拆出但同样偏热的 `space.go` 中 `webSpaceRoutes`
- 目的：减少「几乎每个任务都要动同一个文件」带来的合并冲突，配合合并策略调整（squash 进 dev、冲突交回原开发 bot）

## 1. 现状与结论

| 指标 | 数值 | 依据 |
|---|---|---|
| api.go 行数 | 676 | `wc -l internal/api/api.go` |
| `Handler` 内直接注册的路由 | 45 条 `a(...)`（需登录）+ 8 处 `mux.Handle/HandleFunc` | `grep -c` |
| api.go 被改动的提交数 | 32 / 仓库共 203 个提交 | `git log -- internal/api/api.go` |
| space.go 被改动的提交数 | 22 | 同上 |
| provider.go / site.go 被改动的提交数 | 3 / 1 | 已按模块拆出的文件明显更「冷」 |

冲突来源很集中：几乎所有接口都以内联闭包的形式写在 `Handler` 这一个函数里。两个任务各加一条路由时，插入位置往往相邻，git 就会报冲突。

仓库里已经有现成的拆分先例：`providerRoutes`、`webSpaceRoutes`、`spaceRoutes`、`siteRoutes`、`installRoutes` 都是「模块文件自己注册，`Handler` 只调一行」。这几个文件改动很少，说明这种做法有效。

**结论：可行，风险低。** 方案是在同一个 Go 包 `api` 里按文件拆，不拆成子包：

- 不拆子包时，`decode`、`readBody`、`ok`、`intParam`、`s.cached`、`s.auth`、`noteCache/noteDetail` 这些包内辅助函数可以直接复用，不用导出，也不用改签名。
- Go 1.22+ 的 `ServeMux` 按模式的具体程度匹配，与注册顺序无关；重复注册同一模式会在启动时 panic。所以只要模式字符串不变，搬到哪个文件、按什么顺序注册，行为都一样；如果搬重了，任何构造 `Handler` 的测试都会立刻失败。
- `timing.go` 的请求统计以 `r.Pattern` 为键。模式字符串不变，`/api/v1/debug/requests` 里的统计键也不会变。

## 2. api.go 现有路由分组

以下按 `Handler` 里的实际注册内容归类。「鉴权」一列：`a` 表示经 `s.auth`（登录加 CSRF、返回 JSON），`auth-raw` 表示经 `s.auth` 但自己写响应体，`公开` 表示不需要登录。

| # | 分组 | 路由 | 鉴权 |
|---|---|---|---|
| G0 | 基础与会话 | `GET /healthz`、`POST /api/v1/login`、`POST /api/v1/logout`、`GET /api/v1/me`、兜底 `/api/`、Web 静态资源 `/` | 公开 / a |
| G1 | 项目与设置 | `GET /projects`、`GET /projects/{p}`、`PATCH /projects/{p}/settings`、`GET /projects/{p}/branches`、`PUT /projects/{p}/target-branch` | a |
| G2 | 知识、记忆与提案 | `GET/POST /projects/{p}/knowledge`、`GET/POST /projects/{p}/memories`、`PATCH /projects/{p}/memories/{id}`、`GET /proposals/{id}`、`POST /proposals/{id}/{verdict}` | a |
| G3 | 用量、额度与首屏概览 | `GET /projects/{p}/spend`、`GET /projects/{p}/quota`、`GET /bots/{id}/quota`、`GET /projects/{p}/overview`（含 `s.overview` 初始化） | a |
| G4 | Bot | `GET /projects/{p}/bots`、`GET /bots`、`PATCH /bots/{id}`、`DELETE /bots/{id}`、`POST /bots/{id}/restore` | a |
| G5 | 任务与队列 | `GET /projects/{p}/tasks`、`GET/PATCH /tasks/{id}`、`GET /projects/{p}/labels`、`GET /projects/{p}/queue`、`POST /tasks/{id}/move`、`GET /tasks/{id}/verification`、`GET /tasks/{id}/runs`、`POST /tasks/{id}/actions/{action}` | a |
| G6 | 决策与收件箱 | `POST /decisions/{id}/choose`、`GET /inbox`、`POST /inbox/{key}/dismiss` | a |
| G7 | 对话、消息与图片 | `GET /conversations`、`GET/POST /conversations/{id}/messages`、`POST /conversations/{id}/images`、`POST /conversations/{id}/read`、`GET /images/{id}`（含 `acceptsImages`、`intParam`） | a / auth-raw |
| G8 | 原型与产物 | `GET /prototypes/{id}/view`、`GET /prototypes/{id}`、`POST /tasks/{id}/feedback`、`GET /artifacts/{id}`（含 `protoID`、`prototype()`） | a / auth-raw |
| G9 | 事件流与调试 | `GET /events`（`stream()`）、`GET /debug/requests` | a |
| G10 | 空间（零散一条） | `GET /spaces` | a |
| — | 已委托的模块 | `s.providerRoutes(a)`、`s.webSpaceRoutes(a)`、`s.spaceRoutes(mux)`、`s.siteRoutes(mux)`、`s.installRoutes(mux)` | — |

注：上表中除 `/healthz` 外，路径都省略了 `/api/v1` 前缀。

此外，`space.go` 的 `webSpaceRoutes` 里混着不属于「空间」的路由：`POST /projects`、`/projects/{p}/docs*`、`POST /projects/{p}/bots`、`/engines*`、`POST /projects/{p}/tasks`、`/runs/{id}/log|cancel`。它本身也是热点（22 个提交），放在第二阶段一起处理。

## 3. 目标结构：每组迁往哪个文件

约定：每个模块文件导出一个 `func (s *Server) xxxRoutes(r *router)`，模块内的闭包和专用辅助函数跟着搬过去。`router` 是新增的很薄的一层，只封装现有的两种注册方式：

```go
// routes.go（新增）
type router struct {
    s   *Server
    mux *http.ServeMux
}
func (r *router) auth(pattern string, fn handler)        { r.mux.Handle(pattern, r.s.auth(fn)) } // 原 a(...)
func (r *router) handle(pattern string, h http.Handler)  { r.mux.Handle(pattern, h) }            // 原 mux.Handle
func (r *router) public(pattern string, fn http.HandlerFunc) { r.mux.HandleFunc(pattern, fn) }
```

| 分组 | 迁往文件 | 注册函数 | 说明 |
|---|---|---|---|
| G0 | `api.go`（保留，瘦身成「核心」） | `Handler` 本身 + `sessionRoutes` | 保留 `Server`、`handler`、`auth`、`login/logout`、`writeJSON/writeErr/decode/readBody/ok`、`secureHeaders`、兜底 `/api/` 与静态资源 |
| G1 | `projects.go` | `projectRoutes` | 第二阶段把 `webSpaceRoutes` 里的 `POST /projects`、`/projects/{p}/docs*` 也收进来 |
| G2 | `knowledge.go` | `knowledgeRoutes` | 知识、记忆、提案审批 |
| G3 | `overview.go`（已存在）+ `quota.go` | `overviewRoutes`、`quotaRoutes` | `s.overview` 的初始化挪到 `overviewRoutes` 里，或提前到 `Handler` 开头（见第 5 节） |
| G4 | `bots.go` | `botRoutes` | 第二阶段收进 `POST /projects/{p}/bots`；`GET /bots/{id}/quota` 留在 `quota.go`，按「额度」而不是「bot」归类 |
| G5 | `tasks.go` | `taskRoutes` | 第二阶段收进 `POST /projects/{p}/tasks`、`/runs/{id}/log|cancel` |
| G6 | `decisions.go` | `decisionRoutes` | 决策与收件箱 |
| G7 | `chat.go` | `chatRoutes` | 连同 `acceptsImages`；`intParam` 是通用工具，留在 api.go |
| G8 | `prototypes.go` | `prototypeRoutes` | 连同 `protoID`、`prototype()`；`secureHeaders` 里对 `/api/v1/prototypes/` 的放行仍留在核心 |
| G9 | `events.go` | `eventRoutes` | 连同 `stream()`；`/debug/requests` 可放在 `timing.go` 末尾 |
| G10 | `space.go` | 并入 `webSpaceRoutes` | 只有一行 |
| 已委托 | `provider.go`、`space.go`、`site.go` | 不变 | 只把参数从 `a`/`mux` 改为 `*router`（可选，见第 5 节） |
| 第二阶段 | `engines.go` | `engineRoutes` | 从 `webSpaceRoutes` 拆出 `/engines*` |

拆完后，`Handler` 只剩初始化和一份注册清单，每个模块一行，按字母序排列：

```go
func (s *Server) Handler(ui fs.FS) http.Handler {
    mux := http.NewServeMux()
    s.initCaches()            // reads / metrics / overview，原先散在注册过程中
    r := &router{s: s, mux: mux}
    s.sessionRoutes(r)
    s.botRoutes(r)
    s.chatRoutes(r)
    s.decisionRoutes(r)
    s.eventRoutes(r)
    s.knowledgeRoutes(r)
    s.overviewRoutes(r)
    s.projectRoutes(r)
    s.prototypeRoutes(r)
    s.providerRoutes(r)
    s.quotaRoutes(r)
    s.siteRoutes(r)
    s.spaceRoutes(r)
    s.taskRoutes(r)
    s.installRoutes(r)
    s.fallbackRoutes(r, ui)   // /api/ 兜底与静态资源
    return s.metrics.wrap(secureHeaders(mux))
}
```

之后的日常任务只改自己模块的文件。只有新增模块时才需要在清单里加一行，而这种情况很少。

不采用 `init()` 自注册：它能做到中央清单零改动，但注册关系变成隐式的，排查「这条路由在哪」反而更难，而且收益不大，因为新增模块本来就少。

## 4. 迁移顺序

每一步单独作为一个小任务：纯搬移、不改行为，一个任务对应 dev 上一个 squash 提交。顺序按「被改得多的先搬」排，同时让第 0 步先把安全网铺好。下表的热度是 api.go 历史提交中改动到该组路由的提交数。

| 步 | 内容 | 热度 | areas |
|---|---|---|---|
| 0 | 新增 `routes.go`（`router` 类型）与 `routes_test.go`（路由清单快照，见第 5 节）；把 `s.reads`、`s.metrics`、`s.overview` 的初始化提到 `Handler` 开头。**不搬任何路由** | — | `internal/api/routes*.go`、`api.go` 头部 |
| 1 | G5 任务与队列 → `tasks.go` | 5 | `internal/api/tasks.go`、`api.go` |
| 2 | G4 Bot → `bots.go`，G3 用量额度 → `quota.go` / `overview.go` | 4 / 3 | `bots.go`、`quota.go`、`overview.go`、`api.go` |
| 3 | G8 原型与产物 → `prototypes.go` | 4 | `prototypes.go`、`api.go` |
| 4 | G7 对话与图片 → `chat.go`，G6 决策收件箱 → `decisions.go` | 3 / 1 | `chat.go`、`decisions.go`、`api.go` |
| 5 | G2 知识记忆 → `knowledge.go`，G1 项目设置 → `projects.go` | 3 / 2 | `knowledge.go`、`projects.go`、`api.go` |
| 6 | G9 事件与调试 → `events.go` / `timing.go`，G10 → `space.go`，G0 收尾成 `sessionRoutes` + `fallbackRoutes`；已委托模块统一改为接 `*router` | 2 | `api.go`、`events.go`、`provider.go`、`space.go`、`site.go` |
| 7（第二阶段） | 拆 `webSpaceRoutes` 里的非空间路由：projects/docs → `projects.go`，bots 创建 → `bots.go`，tasks 创建、runs → `tasks.go`，engines → `engines.go` | space.go 22 个提交 | `space.go` 及上述文件 |

第 1–6 步之间没有依赖，都只依赖第 0 步，可以并行开发，但合并必须串行（合并锁本来就保证这一点）。建议一次只派 1–2 步，避免这些步骤之间互相在 api.go 上冲突。

预计第 6 步完成后，api.go 降到 250 行左右，只剩核心与工具函数，且不再含任何业务路由。

## 5. 迁移期间怎么保持兼容

**对外行为不变**

- 只搬代码，不改路由模式字符串、HTTP 方法、鉴权方式（`a` 还是 `a`，`mux.Handle(s.auth(...))` 还是 auth-raw，公开的还是公开）、请求体大小上限和错误码。
- `secureHeaders` 和 `metrics.wrap` 的包裹层不动，仍在 `Handler` 最外层；对原型与站点路径的 CSP 放行逻辑留在核心。
- 前端、space 端、PM 工具调用的 URL 全部不变，不需要任何配套改动。

**安全网（第 0 步加）**

- 路由清单快照测试：`router` 在注册时顺带把 `pattern` 和鉴权类型（auth / auth-raw / public）记进一个切片；`routes_test.go` 构造 `Handler` 后与 `testdata/routes.golden` 比对。第 0 步基于当前 api.go 生成 golden，之后每一步搬移都必须让 golden **零差异**。真正新增或删除路由的业务任务才更新 golden，评审时一眼就能看出改了哪条接口。
- 重复注册在启动时就会 panic，现有 `api_test.go`、`queue_test.go`、`images_test.go` 等构造 `Handler` 的测试都会覆盖到。
- 每步必跑 `go vet ./internal/api/... && go test ./internal/api/...`，以及 `scripts/` 中现有的检查。评审时用 `git diff --color-moved=zebra` 确认改动是整段移动，而不是改写。

**旧签名过渡**

- 第 0–5 步期间，`providerRoutes(a)`、`webSpaceRoutes(a)`、`spaceRoutes(mux)` 等已委托函数保持原签名不动，`Handler` 里照旧传 `a` 和 `mux`（`a` 由 `r.auth` 得到，`mux` 就是 `r.mux`）。第 6 步再统一改成 `*router`，避免同时动多个已委托文件。

**与在途任务的冲突**

- 每一步搬移合进 dev 后，按合并规则，在途任务会自动同步 dev。如果某个在途任务在被搬走的那段代码附近加了路由，会冲突一次，冲突自动交回原开发 bot。处理方式固定：把自己新加的那条路由写进对应的新模块文件，然后删掉冲突块里 api.go 的那份。建议 PM 派这些搬移任务时，在任务说明里附上这条处理办法和第 3 节的「分组 → 文件」对照表。
- 派搬移任务前先看一眼看板：动到同一分组、处于开发中或待验收的任务多于 2 个时，就把这一步往后排，先搬别的组。
- 搬移任务本身必须尽量快合：一步只搬 1–2 组，评审只看 `--color-moved` 的结果，降低它自己在开发期间被别人改动撞上的概率。

**回退**

- 每一步都是 dev 上独立的一个 squash 提交，而且不改行为。出问题时直接 revert 那一个提交即可，golden 文件也会一起回到上一步的状态。

## 6. 不做的事

- 不拆成子包，不引入第三方路由库，不改 `/api/v1` 的 URL 结构或版本号。
- 不借搬移的机会顺手重构业务逻辑（比如把闭包改写成具名方法、调整错误文案），这些另开任务。
- 不改前端调用。

## 7. 请 PM 决定

1. 是否批准按第 3 节的「分组 → 文件」对照表和第 4 节的顺序执行。
2. 是否包含第二阶段（拆 `webSpaceRoutes`），还是等第 1–6 步落地、观察冲突是否下降后再定。
3. 批准后，每一步按一个小任务派发（不建议合成一个大任务）。按父子任务规则，会先建父任务「api 路由按模块拆分」，下面挂 7–8 个子任务，每个子任务的 areas 按第 4 节填写。

建议给每个子任务配的验收检查：

- C1：当搬移完成时，`go test ./internal/api/...` 应通过，且 `routes.golden` 无差异。
- C2：当搬移完成时，`grep -c 'a("' internal/api/api.go` 应比上一步减少相应的条数。
