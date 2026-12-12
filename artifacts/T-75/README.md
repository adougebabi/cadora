# T-75 重置卡验收

按补充要求，重置卡没有到期时间，取消只写操作记录。

| 条件与预期 | 可执行检查 |
| --- | --- |
| C1 当点击解除时，应立即清除目标额度提示，让排队任务和因额度暂停的任务都可领取。 | `go test ./internal/store -run 'TestQuotaResetCard|TestQuickFailureNotQuota'` |
| C2 当登录用户解除时，应能在对应空间和引擎下查到操作人和时间。 | `go test ./internal/api -run TestQuotaResetSession` |
| C3 当取消解除时，应记录取消人和时间，继续放行。 | `go test ./internal/store -run TestQuotaResetCard` |
| C4 当过去 48 小时且上报旧用量时，应继续放行。 | `go test ./internal/store -run TestQuotaResetCard` |
| C5 当重置后再次报额度不足时，应保留失败记录和原文，重新提示。 | `go test ./internal/store -run TestQuotaResetCard` |
| 当查看 375 和 768 宽度的额度提示时，应能操作并读到恢复文案，无横向溢出。遵循 C-01、C-08、U-39、U-34、A-09。 | 在 web 下执行 `VITE_DATA=mock pnpm exec vite build && node e2e/quota.mjs https://mock.local ../artifacts/T-75` |

本次浏览器运行环境无法直接截屏，以下 PNG 由 Chromium 以屏幕样式导出 PDF 后转换。

| 宽度 | 解除前 | 解除后 |
| --- | --- | --- |
| 375 | [额度提示](quota-375.png) | [重置记录](reset-375.png) |
| 768 | [额度提示](quota-768.png) | [重置记录](reset-768.png) |
