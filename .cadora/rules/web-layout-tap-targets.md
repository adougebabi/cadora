---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  ≤768px 视口下，所有可点击元素（button、[role=button]、[role=tab]、a[href]、input、summary）的命中区域 ≥ 44×44px；
  ≥1024px 视口下 ≥ 32×32px；任意两个相邻可点击元素的命中区域互不重叠
check: todo
origin: [T-549, T-567]
---
# 触控热区下限

- 命中区域 = 元素盒加上透明 `::after` 扩展区。视觉可以更小，用透明扩展区补足热区。
- 尺寸取 token：`--ui-control-h-touch`（触屏）、`--ui-control-h-compact`（桌面紧凑），不写死像素。
- 例外：正文内联引用（任务号、@bot、commit）标了 `data-inline-ref` 的，只检查扩展后的热区，不要求撑高行距。
