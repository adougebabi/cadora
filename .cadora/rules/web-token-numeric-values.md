---
domain: web/token
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  新增或修改的 web/src 代码（tokens.css 与 components/ui 除外）不引入像素任意值：Tailwind 类 p-/m-/gap-/rounded-/text-/h-/w-/min-h-/max-w-
  后不跟 [Npx] 或 [Nrem]，style 属性不写 px 数值；间距、圆角、字号、控件高度、卡片宽度通过 --ui-* token 或其映射类取值
check: node web/scripts/check-web-rules.mjs --rule=numeric-values {target}
origin: [T-485, T-544]
---
# 尺寸数值取 token，效果图只定结构

- 效果图、参考图定的是结构：层级、容器层数、有哪些元素、语义色分工、按钮主次、文案结构。图上的像素值不照抄。
- 图上的数值和 token 冲突时以 token 为准，不算实现错误，验收不以此打回。
- token 没有合适档位时，先在 tokens.css 加档位（写清用途），再引用。
- 例外：图片/媒体的 aspect-ratio、1px 描边、动画时长不算尺寸 token。
