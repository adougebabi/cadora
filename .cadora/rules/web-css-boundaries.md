---
domain: web/component
roles: [pm, dev, verify]
paths: ["web/src/index.css", "web/src/styles/", "web/src/components/ui/button.css"]
assert: >-
  web/src/index.css 及其经 @import 引入的一方全局样式表里，不新增只服务于单个组件或页面的选择器；
  组件样式写在由该组件自己导入的样式文件里，全局样式表只新增主题变量、全局基类和跨组件通用规则
check: node web/scripts/check-web-rules.mjs --rule=css-boundaries {target}
origin: [T-1001, T-1005]
---
# 组件样式不写进全局样式表

## 适用范围

- `web/src/index.css`，以及从它出发沿 `@import` 能到达的一方样式表（现为 `web/src/styles/` 下的 tokens、iris-*、motion、tap-targets 和 `web/src/components/ui/button.css`）。名单由脚本按导入关系现算，新导入的样式表自动纳入。
- 不在范围内：组件或页面在自己的模块里导入的样式文件（如 `card.tsx` 导入的 `card.css`），以及 npm 包的样式。

## 检查

`node web/scripts/check-web-rules.mjs --rule=css-boundaries {target}`

- 只拦增量：比较合并基点与 HEAD（不带 `{target}` 时比较 HEAD 与工作区）的全局选择器，多出来的才报错。存量规则可以改声明、在全局表之间移动或删除；给已有组件选择器再加一条规则算新增。
- 拦截：选择器里出现未列入共享名单的 class、id 或 `data-*` 属性，写在 `@media`、嵌套、`:is()` / `:has()`、`@utility`、`@scope` 里也一样。
- 放行：`:root` / `.dark` 主题变量、`@theme`、`@keyframes`、只用元素、role 或 aria 的全局基类，以及只用共享名单内名字的规则。
- `button.css` 虽由 index.css 导入，用途是按钮组件自己的样式，只放行带 `data-button-*` 的选择器。
- 共享名单在 `web/scripts/css-boundaries.mjs`。确有多个互不相关的组件共用时才往里加，并在 PR 里说明哪些组件在用；名单是否合理由评审判断。
- 同一检查还拦截 `web/src` 下任何 CSS 新增的 `!important`。

## CI 实际行为

- CI 的 Web 任务在每个 PR 上以目标分支为 `{target}` 跑全部 Web 静态规则，其中包含本检查，命中即失败；合并后的推送不再跑，发版标签触发的 CI 也跳过这一步。
- 每次 CI 都跑 `pnpm test:rules`，用最小差异样例验证本检查的拦截与放行。
- PM 派工时在 brief 里写明「推送前在本地跑通 Web 静态规则、type-check、build、demo build」，不要等 CI 报错再回来改一轮。
