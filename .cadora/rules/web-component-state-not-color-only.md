---
domain: web/component
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  所有表达状态的元素（状态点、语义色徽标、语义色边框或底色的卡片）在自身或同一行内有非空的可见文字，
  或有可读的 accessible name（aria-label / sr-only 文字）；去色截图下每种状态仍能区分
check: node --test --test-name-pattern=web-component-state-not-color-only web/e2e/layout-invariants.test.mjs
origin: [T-59, T-427]
---
# 状态不只靠颜色

- 状态用「形状不同的图标 + 简短文字」表达，颜色只是加强。
- 正常 / 已通过的项用低对比中性文字，只给需要处理的异常项用语义色，并在就近位置给处理入口。
- 表单错误除红框外要有错误图标、原因文字，并设 `aria-invalid` 与 `aria-describedby`。
