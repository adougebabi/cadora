---
roles: [dev, design, verify]
paths: ["web/src/", "web/e2e/"]
---
# 全局骨架规范：AppShell + PageHeader（PC）与移动端壳子

> 来源：用户 12-18 提出的《PC 桌面端全局骨架规范（>= 1024px）》《手机移动端全局骨架规范（< 768px）》。
> 适用范围：所有前端页面改动与设计原型。数值一律以项目 design token（`web/src/styles/tokens.css`）为准，引用处出现的 class 名按规范执行；确需自定义的间距/圆角取 token 档位，不写死颜色字面量。

## 一、PC 桌面端（>= 1024px）

### 1. 外层布局
- 外框容器：`flex h-screen overflow-hidden`，保证左侧栏与顶部栏固定、不随内容滚动。
- 左侧主侧边栏：`w-[240px] shrink-0 border-r h-screen overflow-y-auto`，保留现有结构（Cadora Logo、搜索、公共收件箱、项目树、底部用户与设置齿轮）。
- 右侧主区：`flex-1 min-w-0 flex flex-col h-screen bg-[var(--bg-canvas)]`。统一画布底色，不给某个页面单独加一层圆角外框或小边框。

### 2. 统一顶部 PageHeader（全站复用同一个组件）
- 尺寸与分割线：`h-14 shrink-0 px-6 flex items-center justify-between border-b border-[var(--border-default)] bg-[var(--bg-surface)]`。
- 左侧：标题 / 面包屑 + 一行状态副文案（如 `cadora / PM 直连`、`cadora / 项目组`、`公共收件箱`、`设置`）。
- 右侧：页面级视图切换（下划线 Tabs）或操作图标/按钮，统一 `h-8` 或 `h-9`、`w-auto`。
- 硬约束：切页面时 PageHeader 的高度、左右内边距、标题字号与底部 1px 分割线位置必须纹丝不动。

### 3. 可选子栏 SubHeaderBar（按需挂载）
- 用于群聊顶部筛选胶囊、看板筛选栏、设置页 4 个一级 Tab 等。
- 样式：紧贴 PageHeader 下方，无独立外框，只用 `px-6 py-2 border-b border-[var(--border-default)]` 轻分隔；没有子栏的页面（如 PM 直连）直接进入内容区。

### 4. 主内容区（无多余嵌套边框）
- 滚动容器：`flex-1 overflow-y-auto px-6 py-4`。
- 内部宽度：看板 / 宽表格页用 `w-full` 流式铺满；PM 直连 / 项目群聊 / 收件箱 / 设置用 `w-full max-w-4xl mx-auto`（或项目统一阅读容器 token），聊天卡片与系统条统一 `w-full`，右边缘与底部输入框严格对齐。
- 底部吸底槽（仅 PM 直连 / 项目群聊）：`shrink-0 px-6 py-3 border-t border-[var(--border-default)] bg-[var(--bg-surface)]`，内部输入框跟随上方消息流同宽。

## 二、手机移动端（< 768px）

### 1. 一级页（工作台 / 收件箱 / 设置）
- 顶部栏：`h-12 shrink-0 px-4 flex items-center justify-between`，左侧放 Logo 或大标题，右侧放精简图标/按钮（统一 `h-8`）。
- 主内容区：`flex-1 overflow-y-auto px-4 pb-24`（底部预留安全距离，防止内容被悬浮 Tab 遮挡）。
- 底部悬浮导航：固定居中悬浮 `fixed bottom-4 left-1/2 -translate-x-1/2 z-40`，胶囊 `rounded-full`，固定 3 项：工作台 | 收件箱 | 设置。

### 2. 二级页（PM 直连 / 项目群聊 / 任务看板 / 空间 / 项目设置）
- 顶部返回栏：`h-12 shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-default)] bg-[var(--bg-surface)]`，左侧固定「← 返回 + 标题」，右侧 1 个紧凑操作按钮（`h-8 px-3 w-auto`）或设置图标。
- 可选筛选 / Tab 条：紧贴返回栏下方，`overflow-x-auto flex-nowrap no-scrollbar px-4 py-2`，单行横滑、禁止折行。
- 主内容区：`flex-1 overflow-y-auto px-4 py-3`，单列流式 `w-full`。
- 进入二级页后自动隐藏底部悬浮导航，把底部空间让给聊天输入框或页面主操作。

### 3. 移动端全局兜底
- 所有可点击元素统一 `-webkit-tap-highlight-color: transparent`，按压态只做轻微 opacity 或 `scale(0.98)`，禁止大块矩形高亮。
- 全局禁止横向溢出（外层 `overflow-x-hidden`）；长文本、分支名、命令行用 `truncate` 或 `break-all`。

## 三、验收要点
- PC 侧：PageHeader 在各页面之间高度、内边距、分割线位置一致；内容区不出现多余嵌套边框或圆角外框。
- 手机侧：一级页顶部栏高度统一、内容不被底部胶囊 Tab 遮挡；二级页有返回栏、无底部悬浮导航；筛选条单行横滑不折行；所有宽度无横向溢出。
- 证据口径按项目既有的截图类验收标准执行（对应改动位置的截图 + 五档宽度对比）。
