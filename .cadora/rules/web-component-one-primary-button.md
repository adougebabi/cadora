---
domain: web/component
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  同一卡片、[role=toolbar]、[role=dialog] 或 Sheet 内，可见的实心主按钮（Button variant=primary）数量 ≤ 1；
  危险按钮（variant=danger）与主按钮不相邻，且按钮文案不是「确定」「提交」「是」「否」
check: node --test --test-name-pattern=web-component-one-primary-button web/e2e/layout-invariants.test.mjs
origin: [T-591]
---
# 一个操作组最多一个实心主按钮

- 其余按钮用 secondary / ghost；删除、取消任务等破坏性操作用 danger，放到对齐边的对侧。
- 排序全站统一：右对齐组左轻右重，左对齐组左重右轻，竖排上重下轻。
- 文案用动词加对象（「删除空间」「保存槽位」）。
- 按钮统一用 `Button` 组件，不用 `<div onClick>`。
