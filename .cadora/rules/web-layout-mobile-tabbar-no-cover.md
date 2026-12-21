---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/components/layout/"]
assert: >-
  375px 视口下：一级页（工作台、收件箱、设置）滚到底时，最后一个内容元素的 bottom ≤ 底部悬浮导航的 top；
  二级页（PM 直连、项目群聊、看板、空间、项目设置、任务详情）不渲染底部悬浮导航
check: node --test --test-name-pattern=web-layout-mobile-tabbar-no-cover web/e2e/layout-invariants.test.mjs
---
# 手机底部导航不压内容

- 一级页的滚动区底部留出导航高度加安全区的内边距。
- 进入二级页后隐藏底部导航，把底部让给输入框或页面主操作。
