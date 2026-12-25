---
domain: web/layout
roles: [design, dev, verify]
paths: ["web/src/components/layout/", "web/src/pages/"]
assert: >-
  同一层级的页面之间，页头的高度、左右内边距、标题字号、底部分割线的 y 坐标完全相等（PC 在 1024/1280/1440 比较
  DesktopPageHeader，手机在 375 比较 MobilePageHeader）；PC 页头高度等于 `--ui-page-header-h`，手机顶栏高度等于 `--ui-page-header-mobile-h`；标题和副标题单行，不换行
check: node --test web/e2e/page-header-consistency.test.mjs
origin: [T-439, T-440, T-613, T-618]
---
# 页头跨页面一致

- PC 所有页面共用 `DesktopPageHeader`，手机所有页面共用 `MobilePageHeader`，不自写页头。
- 页头下的可选子栏统一用 `SubHeaderBar`，没有子栏的页面直接进内容区。
- 手机项目视图（群聊 / 看板 / 知识 / 自动化）和设置范围（设置 / 项目设置 / 空间）在顶栏下方放一行等分的下划线页签，页签行不计入顶栏高度。
- 标题、副标题过长时单行省略（文本块 `min-w-0 flex-1`，右侧操作 `shrink-0`），不挤压右侧图标。
