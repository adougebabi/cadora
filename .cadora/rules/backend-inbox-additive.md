---
domain: backend/structure
roles: [dev]
paths: ["internal/store/inbox.go"]
assert: "internal/store/inbox.go 只做提醒的落库、去重和分组：不出现失败分类、额度或鉴权判定逻辑；新增一类提醒的改动只新增分支和文案，不修改已有提醒的条件、分组名和文案"
judgment: "要读改动判断是不是把判定写进了 inbox.go、是否动了已有提醒；验收看 diff"
origin: [T-420]
---
# 收件箱提醒只追加，判定留在各自的模块

- 什么算卡住、额度受限、鉴权失败，写在产生事件的模块里；inbox.go 只把已有事件落成提醒。
- 确实要改共享的提醒逻辑，在验收标准里写明改哪条、为什么。
