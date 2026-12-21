---
domain: db/migration
roles: [pm, dev]
paths: ["internal/store/schema_v*", "internal/store/store.go", "scripts/check-migrations.sh"]
assert: "目标分支上已存在的迁移文件，内容和文件名相对目标分支一字不变；结构变化只能通过新增迁移文件"
check: "sh scripts/check-migrations.sh {target}"
origin: [T-167]
---
# 已发布的迁移只能新增，不能修改

- 要补结构就新建下一个版本的迁移，写清补什么、为什么补；不往已发布的迁移里追加语句、不改名。
- 合并冲突碰到迁移文件：保留目标分支上的版本，本任务另起一个新文件。
- 本地先跑 `sh scripts/check-migrations.sh origin/dev`。
