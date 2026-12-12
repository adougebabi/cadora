# T-128 侧栏导航

截图来自 Chromium，使用应用自带的演示数据。每个宽度均包含两种导航状态。

| 视口宽度 | 浅色 | 暗色 |
| --- | --- | --- |
| 375 px | [菜单](375-light-board.png) · [抽屉](375-light-navigation.png) | [菜单](375-dark-board.png) · [抽屉](375-dark-navigation.png) |
| 768 px | [菜单](768-light-board.png) · [抽屉](768-light-navigation.png) | [菜单](768-dark-board.png) · [抽屉](768-dark-navigation.png) |
| 1280 px | [图标栏](1280-light-icons.png) · [展开](1280-light-navigation.png) | [图标栏](1280-dark-icons.png) · [展开](1280-dark-navigation.png) |

## 复测

在 web 目录运行下列命令。导航测试覆盖 C1–C5、C7、C8，检查图标栏宽度、快捷入口、提示、高亮、刷新、抽屉和溢出，涉及 U-04、U-39、A-02、C-03、C-09、P-08。第二组使用生产构建和模拟 HTTP 响应，检查 C6 的运行点、角标上限和归零。

```sh
VITE_DATA=mock pnpm exec vite build --outDir dist-mock
node e2e/t126-navigation.mjs dist-mock
pnpm build
node e2e/t77-running.mjs
```
