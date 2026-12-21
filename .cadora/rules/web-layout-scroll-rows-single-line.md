---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  在五档标准视口下，横向标签行 / 胶囊行 / 筛选行（[role=tablist] 及 Chip 组容器）的所有直接子项 offsetTop 相同（单行不折行），
  且容器 offsetHeight − clientHeight = 0（不露出横向滚动条）
check: node --test --test-name-pattern=web-layout-scroll-rows-single-line web/e2e/layout-invariants.test.mjs
origin: [T-369]
---
# 标签行、胶囊行单行横滑，不露滚动条

- 容器用 `flex flex-nowrap overflow-x-auto no-scrollbar`（`no-scrollbar` 在 index.css 已有），子项 `shrink-0`、文字 `whitespace-nowrap`。
- 放不下时横向滑动；最后一项不能被裁到看不出还能滑（容器右侧保留内边距或露出下一项边缘）。
- 例外：PC 端筛选区明确设计为自然换行的 Chip 组，需在组件上标注，不算违反。
