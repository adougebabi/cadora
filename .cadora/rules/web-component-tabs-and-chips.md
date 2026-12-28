---
domain: web/component
roles: [design, dev, verify]
paths: ["web/src/"]
assert: >-
  切换同一层视图的控件是 [role=tablist]，选中项用底部下划线指示且选中项没有填充底色；筛选控件是 button[aria-pressed]；
  新增代码不使用 Segmented / ToggleGroup 或带灰色底的分段容器做视图切换或筛选
check: node web/scripts/check-web-rules.mjs --rule=tabs-and-chips {target}
origin: [T-583]
---
# 切视图用下划线 Tabs，筛数据用 Chip

- 下划线 Tabs：设置分组、项目知识标签、看板列切换等。整行一条底部分隔线，项宽随内容，不换行；支持方向键与 Home/End。
- Chip：筛选状态、计数、时间窗这类互斥或多选筛选。全圆角、细边框、宽随内容；同组等高等距；状态配圆点或文字。
- hover 只降文字透明度（`--ui-press-opacity`），不出现矩形底色块。
- 现有 Segmented 用法逐步替换，替换时只换控件，不动业务逻辑。
- 例外：随表单一起保存的 2–4 项互斥选择（外观主题、合并方式、默认引擎、自动化频率、开 PR / 直接推送）可以用分段控件，它是单选组而不是视图切换或筛选；整组一个 Tab 停靠点，方向键切换（U-72），选中项除底色外还有文字或勾选区分。视觉稿里用分段控件做筛选（任务状态、消息范围、额度时间窗）或视图切换（版本对照、原型宽度）的地方，实现时分别换成 Chip 和下划线 Tabs。
