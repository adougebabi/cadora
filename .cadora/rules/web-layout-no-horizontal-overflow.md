---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  在 375、768、1024、1280、1440 五档视口下，每个路由页面的 document.scrollingElement.scrollWidth ≤ clientWidth，
  且除白名单外没有元素的右边界超出视口宽度
check: node --test --test-name-pattern=web-layout-no-horizontal-overflow web/e2e/layout-invariants.test.mjs
origin: [T-369]
---
# 任何标准视口都不出现页面级横向溢出

- 长文本、分支名、命令、URL 用 `truncate`、`line-clamp` 或 `[overflow-wrap:anywhere]` 收住；横向 flex 行里的文本子项加 `min-w-0`，右侧按钮/时间戳 `shrink-0`。
- 白名单（只允许在自身容器内横向滚动，不撑宽页面）：看板列容器、宽表格（`<table>` 的外层滚动容器）、代码块 `<pre>`。
- 不用 `100vw` / `w-screen` 铺满，用 `w-full`。
