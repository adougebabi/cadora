---
domain: web/component
roles: [design, dev, verify]
assert: "所有表达状态的元素（状态点、语义色徽标、语义色边框或底色的卡片）在自身或同一行内有非空的可见文字，或有可读的 accessible name；去色截图下每种状态仍能区分"
check: "todo"
---
# 状态不只靠颜色

- 状态用「形状不同的图标 + 简短文字」表达，颜色只是加强。
- 表单错误除红框外要有原因文字，并设 `aria-invalid` 与 `aria-describedby`。
