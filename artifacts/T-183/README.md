# T-183 项目组单行顶栏与视图切换：验证步骤

截图（375 / 768 各一组）：

- `group-chat-*.png`：进入项目组的默认样子，一行 48px 顶栏：左圆形返回、中间「项目名 · 群聊 ▾」、右侧 筛选 + 更多 两个图标；没有副标题，过滤条收起。
- `group-filter-*.png`：点右上角筛选图标后展开的任务过滤条（全部消息 / 任务胶囊 / 搜索消息）。
- `group-switcher-*.png`：点开中间下拉，三个视图，当前视图高亮并打勾。
- `group-collapsed-*.png`：向下读长对话时，顶栏收成左上角悬浮微胶囊 `< 项目名 · 群聊 ▾`。

自动检查（在 `web/` 下）：

```sh
VITE_DATA=mock npx vite build
node e2e/t183-group-bar.mjs dist ../artifacts/T-183
# ok 375: bar 48px, right buttons 2, filter folded, capsule at (8,8), view remembered
# ok 768: bar 48px, right buttons 2, filter folded, capsule at (8,8), view remembered
```

## 滚动收起怎么复现

1. 打开 `#/p/cc/group`（mock 数据的 companion-chat 项目组），群聊会自动滚到最新消息，此时顶栏完整显示（程序触发的滚动不会收起顶栏）。
2. 手指在消息区向上滑（鼠标滚轮向下），往后读对话：滚动超过 48px 且向下移动超过 6px 时，顶栏高度平滑收到 0，左上角出现悬浮微胶囊，胶囊里的返回钮和视图下拉都能直接用。
3. 手指向下滑（滚轮向上）超过 6px，或滚回到顶部，顶栏恢复成 48px 一行，胶囊消失。
4. 看板、项目知识的长列表同样适用；切换视图或项目后顶栏总是先完整显示。

## 记住上次视图

切换视图时按项目记在 localStorage（`group-view:<项目 id>`）。从工作台点「项目名 · 项目组」会直接打开上次的视图；侧栏、任务详情等明确指向某个视图的链接不受影响。

## 说明

- 参考图 I-19/20/21 在运行目录里没有找到，界面按 `.cadora/rules/ui-design-language.md` 二.3 的文字实现。
- 旧的 e2e 脚本（如 `t126-navigation.mjs`、`project-group.mjs`、`t94-subtasks.mjs`）按原来的「群聊 / 任务看板 / 项目知识」标签页定位，需要改成用视图下拉；本任务没有改它们。
