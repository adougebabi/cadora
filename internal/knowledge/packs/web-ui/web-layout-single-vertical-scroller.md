---
domain: web/layout
roles: [design, dev, verify]
assert: "在标准视口（375、768、1024、1280、1440）下，每个路由页面中 overflow-y 为 auto/scroll 且 scrollHeight > clientHeight 的元素（含 document）最多 1 个；抽屉、弹窗、Sheet 的内容区和聊天消息列表不计入"
check: "todo"
origin: [T-274, T-357]
---
# 一个页面只有一个纵向滚动容器

- 页面纵向滚动只由布局的主内容容器负责，页面根节点和页面内区块不各自 `overflow-y: auto`。
- 聊天这类要局部滚动的页面：页面本身固定高度不滚，只留消息列表这一层滚。
