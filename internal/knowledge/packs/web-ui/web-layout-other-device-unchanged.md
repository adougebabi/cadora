---
domain: web/layout
roles: [design, dev, verify]
assert: "只改一端（手机或 PC）的 UI 任务，另一端标准视口下每个受影响页面的可见元素几何（getBoundingClientRect）和计算样式与改动前基线逐项相等；有差异即失败并列出差异元素"
check: "todo"
origin: [T-386, T-440]
---
# 改一端不动另一端

- 基线取任务分支的合并基点，两边用同一份假数据、固定时钟、关闭动画后测量。
- 共用组件要改时，把差异限制在该端的断点内；做不到就把任务改成两端都改，分别验收。
