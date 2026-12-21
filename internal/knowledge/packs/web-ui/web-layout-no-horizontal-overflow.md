---
domain: web/layout
roles: [design, dev, verify]
assert: "在标准视口（375、768、1024、1280、1440，项目另有约定以项目为准）下，每个路由页面的 document.scrollingElement.scrollWidth ≤ clientWidth，且除白名单外没有元素的右边界超出视口"
check: "todo"
origin: [T-369]
---
# 任何视口都不出现页面级横向溢出

- 长文本、分支名、命令、URL 用截断或 `overflow-wrap:anywhere` 收住；横向 flex 行里的文本子项 `min-width: 0`。
- 白名单（只在自身容器内横向滚动，不撑宽页面）：看板列、宽表格的外层容器、代码块。
- 不用 `100vw` 铺满，用 `width: 100%`。
