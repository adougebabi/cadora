---
domain: test/check
roles: [pm]
assert: "同一热点文件（如 web/src/components/chat/pane.tsx）在同一时间只由一个未合并的任务修改：前一个任务合并或取消之前，派给该文件的后续任务必须处于等待状态，不得开工。"
judgment: "机器判断不了：热点文件要靠 PM 看任务 areas 与未合并任务的交集、以及改动落在文件里的哪一块，属于派工时的判断。"
---
# 热点文件单一归属

- 作用域：PM 派工与验收把关。
- 断言：同一个热点文件（如 `web/src/components/chat/pane.tsx`、`web/src/components/chat/index.tsx`、`web/src/components/layout/index.tsx`）在同一时间只由一个未合并的任务修改；前一个任务合并或取消之前，后续要改同一文件的任务不得开工。

## 判断方式（人工判断）

PM 在派工时看该任务 areas 是否与队列中未合并任务的 areas 交集到同一文件：
- 有交集且前一个任务未合并：把后一个任务设为依赖前一个任务（deps），或先做前一个。
- 两个任务改同一文件但改动落在互不相交的函数/组件内：允许并行，但要在 brief 里写明各自负责的代码区域，避免互相覆盖。

## 由来

T-705、T-724、T-847 连续改 `web/src/components/chat/pane.tsx`，加上消息操作条类任务也落在同一片代码，导致重复打回与合并冲突。
