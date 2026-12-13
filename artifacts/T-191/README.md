# T-191 PC 看板单行筛选与折叠列：验证步骤

截图（1440 / 768 / 375）：

- `board-*.png`：默认看板。PC 宽屏顶部只有一行：全部 / 需人工介入 / 运行中 + 搜索框 + 筛选 + 新建任务，右上角是「+ 设计中」「+ 合并中」「✓ 已完成」开关胶囊；合并中有冲突任务（T-27），开关上有红点。下面是待办 / 进行中 / 验收中三列等宽。
- `board-labels-*.png`：点「筛选」后，「全部标签 / bug / 优化 / 技术债 …」在下拉菜单里，不单独占一行。
- `board-expanded-*.png`：三个开关都点开后，各列就地展开，地址不变，红点消失。

卡片上的任务编号是 T-105 的 TaskChip，智能体是 MentionChip 的胶囊形态（不带 @），都可点击，悬停显示最新状态。「队列」入口移到顶栏「更多」菜单里的「任务队列」。

自动检查（在 `web/` 下）：

```sh
node --test e2e/t191-board.test.mjs e2e/t96-board-lanes.test.mjs e2e/t37-queue.test.mjs e2e/t46-lanes.test.mjs
VITE_DATA=mock npx vite build
node e2e/t191-board.mjs dist ../artifacts/T-191
# ok 1440: one toolbar row, labels in menu, 3 default lanes, merge red dot, chips on 6 cards
# ok 768: ...
# ok 375: ...
```

窄屏（< 56rem）同一组控件会换行，不横向滚走。
