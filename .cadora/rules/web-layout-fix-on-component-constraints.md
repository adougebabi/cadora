---
domain: web/layout
roles: [pm, dev, verify]
paths: ["web/src/"]
assert: >-
  UI 修复任务的 diff 不新增只针对单一宽度的分支：不新增 @media (max|min-width: Npx) 规则、
  max-[Npx]: / min-[Npx]: 任意值断点类，也不新增按 window.innerWidth 数值判断的分支
check: node web/scripts/check-web-rules.mjs --rule=component-constraints {target}
origin: [T-446]
---
# 修在组件约束上，不打断点补丁

- 问题改在组件自身的约束上（不随父容器拉伸、`min-w-0`、`max-width` 取 token、容器查询 `@container`），让它在所有宽度都成立。
- 允许使用项目统一断点（Tailwind 的 `md:`、`lg:`，以及 `useIsDesktop`）切换两端结构；不允许为某一个像素宽度单独写特判。
- 一次改动涉及多类卡片时，只在共用容器上改一处。
