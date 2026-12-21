---
domain: db/migration
roles: [pm, dev, verify]
assert: "目标分支上已存在的迁移文件，内容和文件名相对目标分支一字不变；结构变化只能通过新增迁移文件"
check: "MIGRATIONS={paths} sh {pack}/checks/check-migrations.sh {target}"
origin: [T-167]
---
# 已发布的迁移只能新增，不能修改

- 要补结构就新建下一个版本的迁移，写清补什么、为什么。
- 合并冲突碰到迁移文件：保留目标分支上的版本，本任务另起一个新文件。
