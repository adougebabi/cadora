---
domain: web/layout
roles: [design, dev, verify]
assert: "在标准视口下，横向标签行、胶囊行、筛选行容器的所有直接子项 offsetTop 相同（不折行），且容器 offsetHeight − clientHeight = 0（不露出横向滚动条）"
check: "todo"
origin: [T-369]
---
# 标签行、胶囊行单行横滑，不露滚动条

- 容器 `flex-wrap: nowrap; overflow-x: auto` 并隐藏滚动条，子项不收缩、文字不换行。
- 最后一项不能被裁到看不出还能滑：容器右侧留内边距或露出下一项边缘。
- 明确设计为自然换行的筛选组，在组件上注明，不算违反。
