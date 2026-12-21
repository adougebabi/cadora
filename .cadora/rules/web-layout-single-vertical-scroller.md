---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  在 375、768、1024、1280、1440 五档视口下，每个路由页面中 overflow-y 为 auto/scroll 且 scrollHeight > clientHeight 的元素
  （含 document）最多 1 个，即 web/src/components/layout/index.tsx 的 <main>；白名单内的容器不计入
check: node --test --test-name-pattern=web-layout-single-vertical-scroller web/e2e/layout-invariants.test.mjs
origin: [T-274, T-357]
---
# 一个页面只有一个纵向滚动容器

- 页面纵向滚动只由布局的 `<main>` 负责。页面根节点和页面内区块不再写 `overflow-y-auto`，也不写 `h-full`/`h-dvh` 配滚动。
- 白名单（可以有自己的纵向滚动）：抽屉 / 弹窗 / Sheet 的内容区；聊天消息列表（此时页面本身固定高度不滚，只留消息列表这一层）。
- 绝对定位的 `sr-only` 控件会撑高 document，表单页根节点需要 `relative`。
