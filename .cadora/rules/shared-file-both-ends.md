---
roles: [pm, dev]
paths: ["web/src/pages/", "web/src/components/", "web/src/lib/", "web/src/index.css"]
---
# 规则：改两端共用文件时，端标签算两端，改动串行做

背景：最近两周出现 8 次同一文件被两个任务从不同端改的情况（web/src/pages/inbox.tsx、web/src/pages/pm.tsx、web/src/pages/project-settings.tsx、web/src/components/task/index.tsx、web/src/components/bot/avatar.tsx、web/src/index.css）。前一个任务只标了 PC，后一个标手机，结果两端都被改到，标签和实际不符，也容易在合并时撞出冲突。

做法：

- 端标签按文件实际归属算，不按任务标题算。web/src/pages/、web/src/components/、web/src/lib/、web/src/index.css 是两端共用的，只要动了就标两端（PC、手机都打）。
- 派工说明里写明「这次改动会影响另一端的哪些位置」，让后面的任务知道这处已经被改过、不要再重复改。
- 两端共用文件上的改动要串行：前一个任务合并完再派下一个动同一文件的任务，不让两个任务同时改一处。
- 只改一端时，把另一端的验收标准写成守护型（另一端不受影响），并说明允许的连带改动。
