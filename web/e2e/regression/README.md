# 前端回归测试

验收标准标了 `keep` 的界面行为，开发 bot 在这里留一个测试，这个任务验收时会跑它，以后由每日巡检全量跑（`.cadora/recipes/verify.yaml` 的 `audit.regression`）。

写法：

- 一个 `.mjs` 文件一个场景，用 `node web/e2e/regression/<名字>.mjs <预览地址>` 运行；失败时用非 0 退出码退出，并打印哪里不对。
- 地址用 `support/preview-url.mjs` 的 `previewUrl()` 取：先读 `argv[2]`，没有再读环境变量 `BASE_URL`、`BASE_URL_PREVIEW`，都没有就打印「缺少预览地址」并以 1 退出，不要自己写默认地址。它同时给脚本加上单脚本超时（比 `E2E_TEST_TIMEOUT` 少 5 秒，默认 175 秒）。地址是 mock 数据的预览（`VITE_DATA=mock`），路由用 hash，比如 `${base}/#/p/cadora/group`。
- 浏览器用同一文件的 `launchBrowser()` 启动。`CADORA_EVIDENCE_DIR` 只有开发运行时才有，验收时它可能没有，也可能有值但目录里没有 `browser.cjs`，不要直接拿它拼路径。
- 全量跑时失败的脚本会在最后单独重跑一次：重跑通过记为不稳定，不算失败。整组时限用 `E2E_BUDGET`（秒）设，到点停下并点名没跑完和没跑的脚本。开发时想先跑相关的几个，用 `run-regression.mjs <预览地址> --changed`（默认最多 345 秒）。脚本太多、一条命令跑不完时用 `--shard=1/4` 到 `--shard=4/4` 分几条跑，各自计时，合起来每个脚本恰好跑一次。
- 等能证明场景就绪的元素可见以后再断言，不要靠固定的 sleep。
- 文件开头写一行注释，标明对应哪条验收标准：`// cadora: T-512 C2`。
- `--changed` 只跑和改动相关的测试（`select-regression.mjs`：改到的文件 → 用到它的页面 → 这些页面的路由 → 打开这些路由的测试）。测试里直接写 `#/inbox` 这样的地址，或用引号写路由路径；地址在辅助函数里拼的，加一行 `// cadora-routes: /inbox /p/cadora/group` 说明打开哪些页面，否则任何前端源码改动都会跑它。
- 断言这次新增或修好的具体行为：验收会把它复制到改动前的代码上再跑一遍，那时必须失败；守护型标准（「另一端不变」）除外。
- 改了界面或行为，就在同一个改动里更新测它的旧测试，功能没了就删掉。和这次改动无关的测试不要动。

## T-753 验收场景

在 `VITE_DATA=mock` 预览地址后接下表路径。`mock-scenario` 放在 `#` 路由的查询串内，和 `tab` 共用一个 `?`。脚本只需传入预览基础地址，会自行选用对应场景。去掉参数并重新加载即可使用默认 mock 数据。

| 对应脚本 | 注入路径或 fixture | 就绪状态 |
| --- | --- | --- |
| `motion-optimistic-board.mjs` | `/#/p/cadora/group?tab=board&mock-scenario=board` | 待开发泳道有 12 张新增任务卡，保留其他泳道。脚本对 `T-75302` 置顶、对 `T-75303` 做键盘排序，通过 `motion-order` 切换排序响应。 |
| `motion-list.mjs` | `/#/inbox?mock-scenario=inbox-list` | 先显示多行等高加载骨架，再显示可滚动的收件箱列表。 |
| `t739-project-settings-scroll.mjs` | `/#/p/cadora/settings?tab=workflow&mock-scenario=workflow-scroll` | 打开「流程与策略」，额外的工作空间让 `main` 超过一屏。 |
| `t724-plan-card-layout.mjs` | `openPlanCardReply(page, base)`，定义在 `web/e2e/mock-scenarios.mjs` | fixture 打开 `/#/p/cadora/group?mock-scenario=plan-card-reply`，在「待拍板问题」中预填多行答复再交给断言。直接打开 URL 可查看带问题的方案卡。 |
