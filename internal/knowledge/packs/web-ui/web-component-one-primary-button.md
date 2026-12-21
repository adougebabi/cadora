---
domain: web/component
roles: [design, dev, verify]
assert: "同一卡片、[role=toolbar]、[role=dialog] 或抽屉内，可见的实心主按钮数量 ≤ 1；危险按钮与主按钮不相邻；按钮文案不是「确定」「提交」「是」「否」这类不带对象的词"
check: "todo"
---
# 一个操作组最多一个实心主按钮

- 其余按钮用次级或幽灵样式；破坏性操作放到对齐边的对侧。
- 文案用动词加对象（「删除空间」「保存设置」）。
