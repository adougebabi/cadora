---
domain: web/token
roles: [design, dev, verify]
assert: "新增或修改的前端代码不引入像素任意值：间距、圆角、字号、控件高度、容器宽度通过设计 token 或其映射类取值，style 里不写 px 数值（1px 描边、媒体宽高比、动画时长除外）"
check: "SCOPE={paths} node {pack}/checks/check-web-rules.mjs --rule=numeric-values {target}"
origin: [T-544]
---
# 尺寸数值取 token，效果图只定结构

- 效果图定的是结构：层级、容器层数、有哪些元素、语义色分工、按钮主次。图上的像素值不照抄。
- 图上的数值和 token 冲突时以 token 为准，不算实现错误。
- token 没有合适档位时，先加档位再引用。
