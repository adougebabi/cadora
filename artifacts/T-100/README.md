# T-100 排队位次与开始条件

项目内按调度器取任务的顺序计数。同一任务只占一位，受阻时保留位次，后面的任务可能先获得合适的资源。看板排序字段 `queuePos` 仍用于拖动，`queueRank` 只表示排队位次。

| 验收 | 可执行检查 |
| --- | --- |
| C1 当任务排队时，侧栏应显示调度位次（U-15、U-34） | 浏览器用例与 `go test ./internal/store -run TestNextRunPrefersMergeVerifyRework` |
| C2 当有确定的阻塞任务时，应显示相关任务编号与等待条件（U-16、U-34） | `go test ./internal/store -run TestQueueRankRefresh` |
| C3 当无法确定哪个槽位先释放时，应显示「等待槽位空出」 | `cd web && node --test e2e/t37-queue.test.mjs` |
| C4 当队列变化时，刷新后应显示新的位次（P-07） | 浏览器用例与 `go test ./internal/store -run TestQueueRankRefresh` |
| C5 当同一任务同时出现在侧栏与详情时，位次与原因应一致（C-13） | 浏览器用例与 `go test ./internal/api -run TestTaskWaitingReasonsOverHTTP` |

在 web 目录运行 `pnpm build && node e2e/t100-queue.mjs ../artifacts/T-100`。用例通过 mock HTTP 响应检查真实页面，覆盖调序、详情接口旧值、启动后移除提示及页面宽度。当前环境的 Chromium 无法直接截图，以下 PNG 由同一页面按 screen 媒体样式导出 PDF 后以 96 dpi 渲染。

| 宽度 | 项目列表 | 任务详情 |
| --- | --- | --- |
| 375 | [侧栏](sidebar-375.png) | [详情](detail-375.png) |
| 768 | [侧栏](sidebar-768.png) | [详情](detail-768.png) |
| 1440 | [侧栏](sidebar-1440.png) | [同屏对照](detail-1440.png) |
