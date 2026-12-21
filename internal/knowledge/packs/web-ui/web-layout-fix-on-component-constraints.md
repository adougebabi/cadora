---
domain: web/layout
roles: [design, dev, verify]
assert: "UI 修复任务的 diff 不新增只针对单一像素宽度的分支：不新增任意值的 @media (max|min-width: Npx) 规则或任意值断点类，也不新增按 window.innerWidth 数值判断的分支"
check: "SCOPE={paths} node {pack}/checks/check-web-rules.mjs --rule=component-constraints {target}"
origin: [T-446]
---
# 修在组件约束上，不打断点补丁

- 问题改在组件自身的约束上（不随父容器拉伸、`min-width: 0`、`max-width` 取 token、容器查询），让它在所有宽度成立。
- 允许用项目统一的断点切换两端结构；不为某一个像素宽度单独写特判。
