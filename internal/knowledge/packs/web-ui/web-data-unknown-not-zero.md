---
domain: web/data
roles: [design, dev, verify]
assert: "接口没有返回（字段缺失、null 或 undefined）的数值或状态，界面显示为「未知」，不显示为 0、空字符串、「—」或空白；确实为 0 的值才显示 0"
check: "todo"
origin: [T-76]
---
# 不知道就写「未知」

- 「未知」旁边就近说明为什么拿不到。
- 数据层不把缺失值默认成 0；类型上保留 null，到渲染层再决定显示。
