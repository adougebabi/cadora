---
domain: web/token
roles: [design, dev, verify]
paths: ["web/src/", "web/scripts/"]
assert: >-
  web/src 下除 web/src/styles/tokens.css 外，不出现颜色字面量（#hex、rgb()/rgba()、hsl()、oklch() 色值）；
  旧主题颜色变量的取值只能是 var(--ui-*) 别名
check: web/scripts/check-ui-tokens.mjs
origin: [T-485, T-519]
---
# 颜色只走 token

- 颜色的唯一来源是 `web/src/styles/tokens.css` 的 `--ui-*` 变量；页面、组件、Tailwind 任意值类里都用 `var(--ui-*)` 或映射好的主题类名。
- 每个语义只有一个色值：运行中/在线只用 `--ui-running`，成功只用 `--ui-success`，不另起第二套绿或蓝。
- 新增颜色先加 token（亮、暗两套都给），再引用。
- 例外：`web/src/components/ui/`（shadcn 生成）跟上游走；头像矢量的发色/肤色变量也定义在 tokens.css。
