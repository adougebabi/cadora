# T-101 群聊派工验收

每次 `CreateTasks` 只写一条派工消息。计数包括本次新建的开发任务和设计任务，共享设计只计一次，父容器和已存在的依赖不计入。改派由后端与任务、运行记录在同一事务内同步。原指派保存在 `to`，当前改派保存在 `reassignedTo`，改回原人时清除改派标记。历史单卡没有 `live` 标记，保持原样。

| 验收 | 检查 |
| --- | --- |
| C1 当手动改派或调度池换人时，应显示当前 bot | `go test ./internal/store -run 'TestDispatchBatchAndReassignment\|TestPoolHandsWorkToAnotherEngine'` |
| C2 当显示改派时，应同时显示原指派与新 bot（C-20） | `TestDispatchBatchAndReassignment` 和浏览器用例的单卡、批次明细 |
| C3 当一次建多个任务时，应只发一张批次卡（C-20） | `go test ./internal/pm -run TestCreateTasksShareOneDesign` 和 `TestDispatchBatchAndReassignment` |
| C4 当展开时，应能逐项进入详情（P-04、U-39、U-45） | 浏览器用例检查展开、收起、两次跳转和横向溢出 |
| C5 当只派一项时，应保留单卡（C-20） | `TestDispatchBatchAndReassignment` 和浏览器用例 |

在仓库根目录运行浏览器检查。使用真实群聊组件和 mock 数据，截图覆盖两种主题和三个宽度。

```sh
(cd web && VITE_DATA=mock pnpm build)
node web/e2e/dispatch.mjs artifacts/T-101
```

本次环境的 Chromium 无法正常输出合成帧，使用屏幕样式打印 PDF，再以 96 dpi 转为 PNG。受限环境下浏览器用例通过 DOM 点击触发操作。Go 存储测试覆盖真实写入及回读。

| 主题与宽度 | 默认收起 | 展开 | 单任务改派 |
| --- | --- | --- | --- |
| light-375 | [收起](light-375-closed.png) | [展开](light-375-open.png) | [单卡](light-375-single.png) |
| dark-375 | [收起](dark-375-closed.png) | [展开](dark-375-open.png) | [单卡](dark-375-single.png) |
| light-768 | [收起](light-768-closed.png) | [展开](light-768-open.png) | [单卡](light-768-single.png) |
| dark-768 | [收起](dark-768-closed.png) | [展开](dark-768-open.png) | [单卡](dark-768-single.png) |
| light-1440 | [收起](light-1440-closed.png) | [展开](light-1440-open.png) | [单卡](light-1440-single.png) |
| dark-1440 | [收起](dark-1440-closed.png) | [展开](dark-1440-open.png) | [单卡](dark-1440-single.png) |
