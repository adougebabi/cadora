# T-182 底部悬浮导航与工作台首页：验证步骤

截图：`workbench-375.png`、`workbench-768.png`（首屏），`workbench-375-bottom.png`、`workbench-768-bottom.png`（列表滚到底，最后一行在胶囊上方），`inbox-375.png`（收件箱 Tab 选中、输入框不被胶囊挡住）。

复现（在 `web/` 下）：

```sh
corepack pnpm install --frozen-lockfile
VITE_DATA=mock npx vite build
node e2e/t182-workbench.mjs dist ../artifacts/T-182
# 期望输出：
# ok 375: 3 projects, inbox pending 8, tab bar gap 14px
# ok 768: 3 projects, inbox pending 8, tab bar gap 14px
```

脚本在 375 和 768 宽度下检查：

- C1：`主导航` 只有 工作台 / 收件箱 / 设置 三个链接，水平居中，离底边 12~16px，背景 `rgba(255,255,255,0.9)`，有 backdrop blur，选中项文字是 Indigo `#4F46E5`。
- C2：角标数字等于收件箱页「待处理」分组里的条目数（实际数据，不是写死的值）；为 0 时不显示角标。
- C3：顶栏只有 Cadora 标识、`搜索` 按钮、`新建项目` 链接，两个按钮都是 ≥44px 的正圆；顶栏里没有输入框，也没有副标题。
- C4：每个项目分组正好两行：`PM` 和 `项目名 · 项目组`，每行有 `<time>` 和非空摘要（来自会话的 `at` / `preview`）；分组可以折叠、展开。
- C5：在列表前塞入 1200px 占位，滚到底后，最后一行的底边 ≤ 胶囊顶边。
- C6：`scrollWidth` 不超过 `clientWidth`；Tab、列表行、分组标题的可点区域都 ≥44px。
- 另外检查：点搜索后就地出现搜索框并能过滤；点 Tab 能跳转；进入项目组后不显示胶囊；页面没有 JS 报错。
