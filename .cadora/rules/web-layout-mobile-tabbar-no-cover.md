---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/components/layout/"]
assert: >-
  375px 视口下：一级页（工作台、收件箱、设置，以及设置的两个范围：空间、项目设置）滚到底时，最后一个内容元素的 bottom ≤ 底部导航的 top；
  二级页（PM 直连、项目群聊、看板、知识、自动化、任务详情）不渲染底部导航
check: node --test --test-name-pattern=web-layout-mobile-tabbar-no-cover web/e2e/layout-invariants.test.mjs
---
# 手机底部导航不压内容

- 一级页的滚动区底部留出导航高度加安全区的内边距。底部导航是贴底通栏（`--ui-tab-bar-h` + 安全区），画布表面、顶部一条细边框。
- 空间、项目设置从「设置」页头的「切换」进入，属于设置这一级，保留底部导航并高亮「设置」。
- 进入二级页后隐藏底部导航，把底部让给输入框或页面主操作。
