# 前端回归测试

验收标准标了 `keep` 的界面行为，开发 bot 在这里留一个测试，以后每次验收都会跑（`.cadora/recipes/verify.yaml` 的 `e2e-regression` 检查）。

写法：

- 一个 `.mjs` 文件一个场景，用 `node web/e2e/regression/<名字>.mjs <预览地址>` 运行；失败时用非 0 退出码退出，并打印哪里不对。
- 地址从 `process.argv[2]` 读，是 mock 数据的预览（`VITE_DATA=mock`）。路由用 hash，比如 `${base}/#/p/cadora/group`。
- 用 `@playwright/test` 的 `chromium`，等能证明场景就绪的元素可见以后再断言，不要靠固定的 sleep。
- 文件开头写一行注释，标明对应哪条验收标准：`// cadora: T-512 C2`。
- 断言这次新增或修好的具体行为：验收会把它复制到改动前的代码上再跑一遍，那时必须失败；守护型标准（「另一端不变」）除外。
- 不要改动或删除别的任务留下的测试，除非任务的验收标准里写明允许。
