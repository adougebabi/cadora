---
domain: web/layout
roles: [design, dev, verify]
assert: "≤768px 视口下，所有可点击元素（button、[role=button]、[role=tab]、a[href]、input、summary）的命中区域 ≥ 44×44px；≥1024px 视口下 ≥ 32×32px；相邻可点击元素的命中区域互不重叠"
check: "todo"
---
# 触控热区下限

- 命中区域 = 元素盒加透明扩展区（如 `::after`），视觉可以更小。
- 尺寸取项目的设计 token，不写死像素。
